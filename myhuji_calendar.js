// =========================================================================
// MyHUJI Calendar & Exams Exporter (.ics) — Standalone Module for MV3
// =========================================================================

const MYHUJI_OAUTH_AUTH_URL =
	"https://so17.huji.ac.il/oauth/public/auth_code.php/authorize";
const MYHUJI_OAUTH_TOKEN_URL =
	"https://so17.huji.ac.il/oauth/public/auth_code.php/access_token";
const MYHUJI_REDIRECT_URI = "mobittimobileauth://com.mobitti.huji";
const MYHUJI_CLIENT_ID = "mobitti";
const MYHUJI_CLIENT_SECRET = "KKrJg3TKcEWbPBFW22gH2oLOwGFq0XYu";

const MOBITTI_RASHIM_URL = "https://www.mobitti.com/servlet/RashimAppSrv";
const MOBITTI_EXAMS_URL =
	"https://www.mobitti.com/servlet/MobittiController/1.0/mobitti/getExamsForYear";
const MOBITTI_SUPER_CLUB_ID = "75";
const MOBITTI_CLUB_ID = "309";
const STORAGE_KEY_MYHUJI = "myhuji_oauth_config";
const MAX_TIMETABLE_MONTHS = 15;

// --- PKCE & Encoding Helpers ---

// Encode an ArrayBuffer into URL-safe Base64 without padding (RFC 7636)
function base64UrlEncode(buffer) {
	const bytes = new Uint8Array(buffer);
	let binary = "";
	for (let i = 0; i < bytes.byteLength; i++) {
		binary += String.fromCharCode(bytes[i]);
	}
	return btoa(binary)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

// Generate a PKCE code_verifier and its SHA-256 S256 code_challenge
async function generatePkcePair() {
	const randomBytes = new Uint8Array(32);
	crypto.getRandomValues(randomBytes);
	const verifier = base64UrlEncode(randomBytes);
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(verifier)
	);
	const challenge = base64UrlEncode(digest);
	return { verifier, challenge };
}

// Decode standard XML character entities into plain text
function decodeXmlEntities(str) {
	if (!str) return "";
	return str
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.trim();
}

// Extract raw inner content of an XML tag without decoding entities (safe for CDATA/JSON)
function extractRawXmlTag(xml, tag) {
	const match = xml.match(
		new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i")
	);
	return match ? match[1] : "";
}

// Extract and decode inner text of an XML tag
function extractXmlTag(xml, tag) {
	return decodeXmlEntities(extractRawXmlTag(xml, tag));
}

// Extract all occurrences of a repeated XML block
function extractAllXmlBlocks(xml, tag) {
	const regex = new RegExp(
		`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`,
		"gi"
	);
	const results = [];
	let match;
	while ((match = regex.exec(xml)) !== null) {
		results.push(match[1]);
	}
	return results;
}

// Unwrap CDATA verbatim without corrupting embedded JSON quotes; decode entities only if not CDATA
function extractCdata(raw) {
	if (!raw) return "";
	const match = raw.match(/<!\[CDATA\[([\s\S]*?)\]\]>/i);
	if (match) return match[1].trim();
	return decodeXmlEntities(raw);
}

// Escape text fields according to RFC 5545 (iCalendar)
function icsEscape(text) {
	return String(text || "")
		.replace(/\\/g, "\\\\")
		.replace(/;/g, "\\;")
		.replace(/,/g, "\\,")
		.replace(/\r?\n/g, "\\n")
		.trim();
}

// Deterministic 64-bit-like FNV-1a hash for stable VEVENT UIDs across re-imports
function makeStableUid(seed) {
	let h1 = 0x811c9dc5;
	let h2 = 0x01000193;
	for (let i = 0; i < seed.length; i++) {
		const c = seed.charCodeAt(i);
		h1 = Math.imul(h1 ^ c, 0x01000193);
		h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
	}
	return (
		(h1 >>> 0).toString(16).padStart(8, "0") +
		(h2 >>> 0).toString(16).padStart(8, "0") +
		"@myhuji.ext"
	);
}

// --- Date & Time Helpers ---

function pad2(n) {
	return String(n).padStart(2, "0");
}

// Parse DD/MM/YYYY into a local midnight Date object
function parseDdMmYyyy(dateStr) {
	const parts = (dateStr || "").trim().split("/");
	if (parts.length !== 3) return null;
	const day = parseInt(parts[0], 10);
	const month = parseInt(parts[1], 10);
	const year = parseInt(parts[2], 10);
	if (!day || !month || !year) return null;
	return new Date(year, month - 1, day);
}

// Parse YYYY-MM-DD (from <input type="date">) into a local midnight Date object
function parseIsoDate(isoStr) {
	const parts = (isoStr || "").trim().split("-");
	if (parts.length !== 3) return null;
	const year = parseInt(parts[0], 10);
	const month = parseInt(parts[1], 10);
	const day = parseInt(parts[2], 10);
	if (!year || !month || !day) return null;
	return new Date(year, month - 1, day);
}

function formatIcsDate(dateObj) {
	return (
		dateObj.getFullYear() +
		pad2(dateObj.getMonth() + 1) +
		pad2(dateObj.getDate())
	);
}

function formatIcsDateTime(dateObj, timeStr) {
	const [hh, mm] = timeStr.split(":").map((x) => parseInt(x, 10) || 0);
	return `${formatIcsDate(dateObj)}T${pad2(hh)}${pad2(mm)}00`;
}

// Format current UTC timestamp as YYYYMMDDTHHMMSSZ for RFC 5545 DTSTAMP
function formatIcsUtcStamp(dateObj = new Date()) {
	return (
		dateObj.getUTCFullYear() +
		pad2(dateObj.getUTCMonth() + 1) +
		pad2(dateObj.getUTCDate()) +
		"T" +
		pad2(dateObj.getUTCHours()) +
		pad2(dateObj.getUTCMinutes()) +
		pad2(dateObj.getUTCSeconds()) +
		"Z"
	);
}

function formatDateParam(dateObj) {
	return `${pad2(dateObj.getDate())}/${pad2(
		dateObj.getMonth() + 1
	)}/${dateObj.getFullYear()}`;
}

// Determine current HUJI academic year (academic year YYYY begins in October of YYYY-1)
function getAcademicYear() {
	const now = new Date();
	return String(
		now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear()
	);
}

// Resolve start/end Date boundaries from UI options (defaults to today -> 10 months ahead)
function resolveDateRange(options = {}) {
	const now = new Date();
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

	if (options.startDate && options.endDate) {
		const start = parseIsoDate(options.startDate);
		const end = parseIsoDate(options.endDate);
		if (start && end && start <= end) {
			return { start, end };
		}
	}

	const rangePreset = options.range || "year";
	if (rangePreset === "week") {
		const end = new Date(
			today.getFullYear(),
			today.getMonth(),
			today.getDate() + 6
		);
		return { start: today, end };
	}
	if (rangePreset === "month") {
		const end = new Date(
			today.getFullYear(),
			today.getMonth(),
			today.getDate() + 30
		);
		return { start: today, end };
	}
	if (rangePreset === "3months") {
		const end = new Date(
			today.getFullYear(),
			today.getMonth(),
			today.getDate() + 90
		);
		return { start: today, end };
	}

	// Default ("year"): 10 months ahead to cover full academic year (Oct - Jul)
	const end = new Date(
		today.getFullYear(),
		today.getMonth(),
		today.getDate() + 300
	);
	return { start: today, end };
}

// Build list of 1st-of-month DD/MM/YYYY strings covering [startDate, endDate]
function getMonthQueryDatesForRange(startDate, endDate) {
	const dates = [];
	const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
	const limit = new Date(endDate.getFullYear(), endDate.getMonth(), 1);

	while (cursor <= limit) {
		dates.push(formatDateParam(cursor));
		cursor.setMonth(cursor.getMonth() + 1);
	}
	return dates;
}

// --- Storage & Network Helpers ---

async function loadMyHujiConfig() {
	const data = await chrome.storage.local.get(STORAGE_KEY_MYHUJI);
	const cfg = data[STORAGE_KEY_MYHUJI] || {};
	if (!cfg.deviceId) {
		cfg.deviceId = crypto.randomUUID().toUpperCase();
		await saveMyHujiConfig(cfg);
	}
	return cfg;
}

async function saveMyHujiConfig(cfg) {
	await chrome.storage.local.set({ [STORAGE_KEY_MYHUJI]: cfg });
}

// Fetch wrapper with AbortController timeout so unresponsive servers never hang the UI
async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(url, { ...options, signal: controller.signal });
	} catch (err) {
		if (err.name === "AbortError") {
			throw new Error("השרת לא הגיב בזמן (Timeout). נסו שוב.");
		}
		throw err;
	} finally {
		clearTimeout(timer);
	}
}

// --- OAuth2 + PKCE Authentication ---

// Attempt silent JWT refresh using the stored rotating refresh_token
async function refreshHujiJwt(cfg) {
	if (!cfg.refreshToken) return null;

	const body = new URLSearchParams({
		grant_type: "refresh_token",
		refresh_token: cfg.refreshToken,
		scope: "basic",
		client_id: MYHUJI_CLIENT_ID,
		client_secret: MYHUJI_CLIENT_SECRET,
	});

	const res = await fetchWithTimeout(MYHUJI_OAUTH_TOKEN_URL, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
		},
		body: body.toString(),
	});

	if (!res.ok) return null;
	const payload = await res.json();
	if (!payload.access_token) return null;

	if (payload.refresh_token) {
		cfg.refreshToken = payload.refresh_token;
		await saveMyHujiConfig(cfg);
	}
	return payload.access_token;
}

// Open HUJI OAuth2 flow in a background tab, bringing it forward if login/consent is required
async function authenticateHujiViaTab(cfg) {
	const { verifier, challenge } = await generatePkcePair();
	const authParams = new URLSearchParams({
		response_type: "code",
		client_id: MYHUJI_CLIENT_ID,
		redirect_uri: MYHUJI_REDIRECT_URI,
		code_challenge: challenge,
		code_challenge_method: "S256",
		scope: "basic",
	});
	const authUrl = `${MYHUJI_OAUTH_AUTH_URL}?${authParams.toString()}`;

	const authCode = await new Promise((resolve, reject) => {
		let authTabId = null;
		let settled = false;

		const cleanup = () => {
			clearTimeout(timeoutId);
			chrome.webRequest.onBeforeRedirect.removeListener(onBeforeRedirect);
			chrome.tabs.onUpdated.removeListener(onUpdated);
			chrome.tabs.onRemoved.removeListener(onRemoved);
		};

		const finishResolve = (code) => {
			if (settled) return;
			settled = true;
			cleanup();
			if (authTabId !== null) {
				chrome.tabs.remove(authTabId).catch(() => {});
			}
			resolve(code);
		};

		const finishReject = (err) => {
			if (settled) return;
			settled = true;
			cleanup();
			if (authTabId !== null) {
				chrome.tabs.remove(authTabId).catch(() => {});
			}
			reject(err);
		};

		const handleRedirectUrl = (urlStr) => {
			if (!urlStr || !urlStr.startsWith(MYHUJI_REDIRECT_URI))
				return false;
			try {
				const parsed = new URL(urlStr);
				const code = parsed.searchParams.get("code");
				if (code) {
					finishResolve(code);
					return true;
				}
			} catch (e) {}
			finishReject(new Error("לא התקבל קוד אימות מ-HUJI."));
			return true;
		};

		const timeoutId = setTimeout(() => {
			finishReject(new Error("תם הזמן להמתנה להתחברות ל-HUJI SSO."));
		}, 120000);

		// Intercept 302 redirect to mobittimobileauth:// directly from HTTP headers
		const onBeforeRedirect = (details) => {
			if (details.tabId !== authTabId) return;
			handleRedirectUrl(details.redirectUrl);
		};

		const onUpdated = (tabId, changeInfo, tab) => {
			if (tabId !== authTabId) return;
			const currentUrl = changeInfo.url || tab.url || "";

			if (handleRedirectUrl(currentUrl)) return;

			// Bring the tab forward if the user needs to log in OR click "Authorize application"
			if (
				changeInfo.status === "complete" &&
				((currentUrl.includes("idp.cc.huji.ac.il") &&
					currentUrl.includes("login")) ||
					currentUrl.includes("so17.huji.ac.il/authpage/"))
			) {
				chrome.tabs.update(authTabId, { active: true }).catch(() => {});
			}
		};

		const onRemoved = (tabId) => {
			if (tabId === authTabId && !settled) {
				settled = true;
				cleanup();
				reject(new Error("חלון ההתחברות נסגר לפני השלמת האימות."));
			}
		};

		chrome.webRequest.onBeforeRedirect.addListener(onBeforeRedirect, {
			urls: ["https://so17.huji.ac.il/*"],
		});
		chrome.tabs.onUpdated.addListener(onUpdated);
		chrome.tabs.onRemoved.addListener(onRemoved);

		chrome.tabs
			.create({ url: authUrl, active: false })
			.then((tab) => {
				authTabId = tab.id;
			})
			.catch((err) => finishReject(err));
	});

	// Exchange authorization code + PKCE verifier for access & refresh tokens
	const tokenBody = new URLSearchParams({
		grant_type: "authorization_code",
		code: authCode,
		redirect_uri: MYHUJI_REDIRECT_URI,
		client_id: MYHUJI_CLIENT_ID,
		client_secret: MYHUJI_CLIENT_SECRET,
		code_verifier: verifier,
	});

	const tokenRes = await fetchWithTimeout(MYHUJI_OAUTH_TOKEN_URL, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
		},
		body: tokenBody.toString(),
	});

	if (!tokenRes.ok) {
		throw new Error(`שגיאה בקבלת טוקן מ-HUJI (HTTP ${tokenRes.status})`);
	}

	const payload = await tokenRes.json();
	if (!payload.access_token) {
		throw new Error("תגובת ה-OAuth לא הכילה access_token.");
	}

	if (payload.refresh_token) {
		cfg.refreshToken = payload.refresh_token;
		await saveMyHujiConfig(cfg);
	}
	return payload.access_token;
}

async function getValidHujiJwt(cfg) {
	const refreshed = await refreshHujiJwt(cfg);
	if (refreshed) return refreshed;
	return await authenticateHujiViaTab(cfg);
}

// --- Mobitti API Calls ---

// Exchange HUJI JWT for a Mobitti session token (req=376)
async function loginToMobitti(jwtToken, deviceId) {
	const authJson = JSON.stringify({ accessToken: jwtToken });
	const xmlReq =
		`<?xml version="1.0"?><app>` +
		`<req>376</req><club>${MOBITTI_SUPER_CLUB_ID}</club><id></id>` +
		`<api_version>43</api_version><osVersion>ios</osVersion>` +
		`<device_type>iPhone</device_type><device_id>${deviceId}</device_id>` +
		`<appVersion>1.1.7</appVersion><appBuildNumber>29</appBuildNumber>` +
		`<role_id>1</role_id><usingStoredCredentials>0</usingStoredCredentials>` +
		`<authenticationModuleID>9</authenticationModuleID>` +
		`<authenticationData>${authJson}</authenticationData>` +
		`<isPincodeEnabled>false</isPincodeEnabled>` +
		`</app>`;

	const res = await fetchWithTimeout(MOBITTI_RASHIM_URL, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
		},
		body: new URLSearchParams({ appRequest: xmlReq }).toString(),
	});
	if (!res.ok)
		throw new Error(`שגיאה בהתחברות ל-Mobitti (HTTP ${res.status})`);

	const text = await res.text();
	const token = extractXmlTag(text, "id");
	if (!token) throw new Error("ההתחברות ל-Mobitti נכשלה (לא התקבל token).");
	return token;
}

// Fetch a full month of dynamic timetable events (req=183)
async function fetchMobittiMonthTimetable(mobittiToken, deviceId, dateStr) {
	const xmlReq =
		`<?xml version="1.0"?><app>` +
		`<req>183</req><club>${MOBITTI_SUPER_CLUB_ID}</club><id>${mobittiToken}</id>` +
		`<api_version>43</api_version><osVersion>ios</osVersion>` +
		`<device_type>iPhone</device_type><device_id>${deviceId}</device_id>` +
		`<appVersion>1.1.7</appVersion><appBuildNumber>29</appBuildNumber>` +
		`<role_id>1</role_id><date>${dateStr}</date>` +
		`</app>`;

	const res = await fetchWithTimeout(MOBITTI_RASHIM_URL, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
		},
		body: new URLSearchParams({ appRequest: xmlReq }).toString(),
	});
	if (!res.ok) {
		throw new Error(
			`שגיאה במשיכת מערכת חודשית עבור ${dateStr} (HTTP ${res.status})`
		);
	}
	return await res.text();
}

// Fetch all scheduled exams (Moed A + B) for the given academic year
async function fetchMobittiExams(mobittiToken, deviceId, year) {
	const res = await fetchWithTimeout(MOBITTI_EXAMS_URL, {
		method: "POST",
		headers: {
			"Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
		},
		body: new URLSearchParams({
			lang: "he",
			clubId: MOBITTI_CLUB_ID,
			token: mobittiToken,
			deviceId: deviceId,
			year: year,
			type: "0",
		}).toString(),
	});
	if (!res.ok)
		throw new Error(`שגיאה במשיכת לוח מבחנים (HTTP ${res.status})`);

	const payload = await res.json();
	if (payload?.status?.errorCode) {
		throw new Error(
			payload.status.errorMessage ||
				`Exams API error: ${payload.status.errorCode}`
		);
	}
	return Array.isArray(payload.data) ? payload.data : [];
}

// --- ICS Builders ---

// Parse monthly timetable XML into VEVENT strings filtered to [rangeStart, rangeEnd]
function buildLessonEventsFromMonthXml(xmlText, rangeStart, rangeEnd, dtStamp) {
	const events = [];
	const ttDateBlocks = extractAllXmlBlocks(xmlText, "tt_date");

	for (const dayBlock of ttDateBlocks) {
		const dateStr = extractXmlTag(dayBlock, "date");
		const dayDate = parseDdMmYyyy(dateStr);
		if (!dayDate) continue;
		if (dayDate < rangeStart || dayDate > rangeEnd) continue;

		const eventBlocks = extractAllXmlBlocks(dayBlock, "event");
		for (const evBlock of eventBlocks) {
			const filterTitle = extractXmlTag(evBlock, "filterTitle");
			// Skip exam entries in monthly view to avoid duplicating the dedicated exams calendar
			if (filterTitle && filterTitle.includes("מבחן")) continue;

			const rawName = extractXmlTag(evBlock, "name");
			const rawEventData = extractCdata(
				extractRawXmlTag(evBlock, "eventData")
			);

			let parsedData = {};
			if (rawEventData) {
				try {
					parsedData = JSON.parse(rawEventData);
				} catch (e) {}
			}

			const startT = (parsedData.start || "").trim();
			const endT = (parsedData.end || "").trim();
			const title = (parsedData.title || rawName || "").trim();
			const location = (parsedData.location?.name || "").trim();

			if (!title || !startT || !endT) continue;

			// Handle midnight rollover if end time is earlier than or equal to start time
			const [sHh, sMm] = startT
				.split(":")
				.map((x) => parseInt(x, 10) || 0);
			const [eHh, eMm] = endT.split(":").map((x) => parseInt(x, 10) || 0);
			let endDate = dayDate;
			if (eHh * 60 + eMm <= sHh * 60 + sMm) {
				endDate = new Date(
					dayDate.getFullYear(),
					dayDate.getMonth(),
					dayDate.getDate() + 1
				);
			}

			const descParts = [];
			if (filterTitle) descParts.push(`סוג: ${filterTitle}`);
			if (location) descParts.push(`מיקום: ${location}`);
			descParts.push(`תאריך: ${dateStr} (${startT}-${endT})`);

			const uid = makeStableUid(
				`month-ev-${dateStr}-${startT}-${endT}-${title}-${location}`
			);

			const vevent = [
				"BEGIN:VEVENT",
				`UID:${uid}`,
				`DTSTAMP:${dtStamp}`,
				`DTSTART;TZID=Asia/Jerusalem:${formatIcsDateTime(
					dayDate,
					startT
				)}`,
				`DTEND;TZID=Asia/Jerusalem:${formatIcsDateTime(endDate, endT)}`,
				`SUMMARY:${icsEscape(title)}`,
			];
			if (location) vevent.push(`LOCATION:${icsEscape(location)}`);
			if (descParts.length > 0) {
				vevent.push(`DESCRIPTION:${icsEscape(descParts.join("\n"))}`);
			}
			vevent.push("END:VEVENT");
			events.push(vevent.join("\r\n"));
		}
	}

	return events;
}

// Parse exams JSON array into VEVENT strings (timed events or all-day when hours are TBA)
function buildExamEventsFromJson(exams, dtStamp) {
	const events = [];

	for (const ex of exams) {
		const dateStr = (ex.date || "").trim();
		const examDate = parseDdMmYyyy(dateStr);
		if (!examDate) continue;

		const name = (ex.name || "").trim();
		const term = (ex.term || "").trim();
		const task = (ex.task || "").trim();
		const room = (ex.room || "").trim();
		const building = (ex.building || "").trim();
		const campus = (ex.campus || "").trim();
		const teacher = (ex.teacher || "").trim();
		const courseId = (ex.id || "").trim();
		const group = (ex.group || "").trim();
		const status = (ex.status || "").trim();
		const startT = (ex.startTime || "").trim();
		const endT = (ex.endTime || "").trim();

		const summary = term ? `מבחן (מועד ${term}): ${name}` : `מבחן: ${name}`;
		const locationParts = [room, building, campus].filter(Boolean);
		const location = locationParts.join(", ");

		const descParts = [];
		if (term) descParts.push(`מועד: ${term}`);
		if (task) descParts.push(`סוג מטלה: ${task}`);
		if (courseId) descParts.push(`מספר קורס: ${courseId}`);
		if (group) descParts.push(`קבוצה: ${group}`);
		if (teacher) descParts.push(`מרצה: ${teacher}`);
		if (location) descParts.push(`מיקום: ${location}`);
		if (status) descParts.push(`סטטוס: ${status}`);

		const uid = makeStableUid(
			`exam-${courseId}-${term}-${task}-${dateStr}-${startT}`
		);

		const vevent = ["BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${dtStamp}`];

		if (startT) {
			let effectiveEndT = endT;
			if (!effectiveEndT) {
				const [hh, mm] = startT
					.split(":")
					.map((x) => parseInt(x, 10) || 0);
				effectiveEndT = `${pad2((hh + 2) % 24)}:${pad2(mm)}`;
			}
			vevent.push(
				`DTSTART;TZID=Asia/Jerusalem:${formatIcsDateTime(
					examDate,
					startT
				)}`
			);
			vevent.push(
				`DTEND;TZID=Asia/Jerusalem:${formatIcsDateTime(
					examDate,
					effectiveEndT
				)}`
			);
		} else {
			const nextDay = new Date(
				examDate.getFullYear(),
				examDate.getMonth(),
				examDate.getDate() + 1
			);
			vevent.push(`DTSTART;VALUE=DATE:${formatIcsDate(examDate)}`);
			vevent.push(`DTEND;VALUE=DATE:${formatIcsDate(nextDay)}`);
		}

		vevent.push(`SUMMARY:${icsEscape(summary)}`);
		if (location) vevent.push(`LOCATION:${icsEscape(location)}`);
		if (descParts.length > 0) {
			vevent.push(`DESCRIPTION:${icsEscape(descParts.join("\n"))}`);
		}
		vevent.push("END:VEVENT");
		events.push(vevent.join("\r\n"));
	}

	return events;
}

function buildIcsDocument(events, calName) {
	return (
		[
			"BEGIN:VCALENDAR",
			"VERSION:2.0",
			"PRODID:-//HUJI Moodle Downloader - MyHUJI Sync//HE",
			"CALSCALE:GREGORIAN",
			`X-WR-CALNAME:${calName}`,
			"X-WR-TIMEZONE:Asia/Jerusalem",
			...events,
			"END:VCALENDAR",
		].join("\r\n") + "\r\n"
	);
}

// Trigger Chrome download for the generated .ics text
async function downloadIcsFile(icsContent, filename) {
	const dataUrl = `data:text/calendar;charset=utf-8,${encodeURIComponent(
		icsContent
	)}`;

	await new Promise((resolve, reject) => {
		chrome.downloads.download(
			{
				url: dataUrl,
				filename: filename,
				conflictAction: "overwrite",
			},
			(downloadId) => {
				if (chrome.runtime.lastError || !downloadId) {
					return reject(
						new Error(
							chrome.runtime.lastError?.message ||
								"Download failed"
						)
					);
				}
				resolve(downloadId);
			}
		);
	});
}

// --- Main Entrypoint Called from background.js ---
// options: { mode: "timetable" | "exams", range?: "week"|"month"|"3months"|"year"|"custom", startDate?: "YYYY-MM-DD", endDate?: "YYYY-MM-DD" }
async function handleExportMyHujiCalendar(options = {}) {
	const mode = options.mode || "timetable";
	let rangeBounds = null;
	let monthDates = [];

	// Validate custom timetable date range before starting OAuth or network calls
	if (mode !== "exams") {
		rangeBounds = resolveDateRange(options);
		monthDates = getMonthQueryDatesForRange(
			rangeBounds.start,
			rangeBounds.end
		);
		if (monthDates.length > MAX_TIMETABLE_MONTHS) {
			return {
				success: false,
				error: `טווח התאריכים גדול מדי (מקסימום ${MAX_TIMETABLE_MONTHS} חודשים בייצוא אחד).`,
			};
		}
	}

	const cfg = await loadMyHujiConfig();
	const jwtToken = await getValidHujiJwt(cfg);
	const mobittiToken = await loginToMobitti(jwtToken, cfg.deviceId);
	const academicYear = getAcademicYear();
	const dtStamp = formatIcsUtcStamp();

	if (mode === "exams") {
		const exams = await fetchMobittiExams(
			mobittiToken,
			cfg.deviceId,
			academicYear
		);
		const examEvents = buildExamEventsFromJson(exams, dtStamp);

		if (examEvents.length === 0) {
			return {
				success: false,
				error: "לא נמצאו מבחנים משובצים לשנה זו.",
			};
		}

		const icsContent = buildIcsDocument(examEvents, "MyHUJI - לוח מבחנים");
		await downloadIcsFile(icsContent, `MyHUJI_Exams_${academicYear}.ics`);

		return {
			success: true,
			mode: "exams",
			count: examEvents.length,
		};
	}

	// Timetable mode: fetch only the months intersecting the chosen date range
	const { start, end } = rangeBounds;
	const monthXmls = await Promise.all(
		monthDates.map((d) =>
			fetchMobittiMonthTimetable(mobittiToken, cfg.deviceId, d)
		)
	);

	// Deduplicate by UID across month responses
	const uniqueLessonEventsMap = new Map();
	for (const xml of monthXmls) {
		for (const ev of buildLessonEventsFromMonthXml(
			xml,
			start,
			end,
			dtStamp
		)) {
			const uidMatch = ev.match(/UID:([^\r\n]+)/);
			const key = uidMatch ? uidMatch[1] : ev;
			if (!uniqueLessonEventsMap.has(key)) {
				uniqueLessonEventsMap.set(key, ev);
			}
		}
	}

	const ttEvents = Array.from(uniqueLessonEventsMap.values());
	if (ttEvents.length === 0) {
		return {
			success: false,
			error: "לא נמצאו שיעורים משובצים בטווח התאריכים שנבחר.",
		};
	}

	const icsContent = buildIcsDocument(ttEvents, "MyHUJI - מערכת שעות");
	await downloadIcsFile(icsContent, `MyHUJI_Timetable_${academicYear}.ics`);

	return {
		success: true,
		mode: "timetable",
		count: ttEvents.length,
	};
}