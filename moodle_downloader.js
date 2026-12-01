// =========================================================================
// HUJI Moodle Downloader — Course Scraping & Downloading Module
// Exposed on window.HujiMoodleDownloader for content.js UI integration
// =========================================================================
(() => {
	// Guard against duplicate script injection
	if (window.HujiMoodleDownloader) return;

	// Internal module state
	let isAborted = false;
	let isDiskFull = false;
	let isRunning = false;
	let totalTasks = 0;
	let completedTasks = 0;
	let failedDownloads = [];
	let ui = {};

	// Fallback logic to extract clean video URLs from iframes
	function cleanIframeUrl(url) {
		try {
			if (url.includes("youtube.com/embed/")) {
				const urlObj = new URL(url);
				const videoId = urlObj.pathname.split("/").pop();
				return `https://www.youtube.com/watch?v=${videoId}`;
			}
		} catch (e) {}
		return url;
	}

	// Helper function to sanitize strings for Windows Batch script execution
	function sanitizeBat(str) {
		return str.replace(/[\r\n"]/g, "").replace(/%/g, "%%");
	}

	// Generate standard .bat header with FFmpeg verification and automatic winget installation
	function generateBatHeader() {
		let header = "@echo off\r\nchcp 65001 >nul\r\n";
		header += "REM Check for FFmpeg installation\r\n";
		header += "ffmpeg -version >nul 2>&1\r\n";
		header += "if %errorlevel% equ 0 goto :huji_ffmpeg_ok\r\n\r\n";
		header +=
			"echo =======================================================\r\n";
		header +=
			"echo FFmpeg is required once to download Panopto recordings.\r\n";
		header +=
			"echo =======================================================\r\n";
		header += "echo.\r\n";
		header += "where winget >nul 2>&1\r\n";
		header += "if %errorlevel% neq 0 goto :huji_ffmpeg_manual\r\n\r\n";
		header +=
			'choice /C YN /M "Would you like to install FFmpeg automatically now"\r\n';
		header += "if errorlevel 2 goto :huji_ffmpeg_cancel\r\n\r\n";
		header += "echo.\r\n";
		header +=
			"echo Installing FFmpeg via Windows Package Manager (winget)...\r\n";
		header += "echo Please wait (this may take 1-2 minutes)...\r\n";
		header +=
			"winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements\r\n";
		header += "if %errorlevel% neq 0 goto :huji_ffmpeg_manual\r\n\r\n";
		header += "echo.\r\n";
		header +=
			"echo =======================================================\r\n";
		header += "echo FFmpeg installed successfully!\r\n";
		header +=
			"echo Please CLOSE this window and double-click this file again\r\n";
		header += "echo to start downloading your recordings.\r\n";
		header +=
			"echo =======================================================\r\n";
		header += "pause\r\n";
		header += "exit /b\r\n\r\n";
		header += ":huji_ffmpeg_manual\r\n";
		header += "echo.\r\n";
		header +=
			"echo =======================================================\r\n";
		header +=
			"echo Automatic installation is unavailable on this computer.\r\n";
		header +=
			"echo Please download FFmpeg from: https://ffmpeg.org/download.html\r\n";
		header +=
			"echo =======================================================\r\n";
		header += "pause\r\n";
		header += "exit /b\r\n\r\n";
		header += ":huji_ffmpeg_cancel\r\n";
		header += "echo.\r\n";
		header +=
			"echo Installation cancelled. Please install FFmpeg and try again.\r\n";
		header += "pause\r\n";
		header += "exit /b\r\n\r\n";
		header += ":huji_ffmpeg_ok\r\n\r\n";
		return header;
	}

	// Generate a robust FFmpeg command with PowerShell verification to prevent zero-byte files on Disk Full
	function generateSafeFfmpegCommand(url, outputPath) {
		const safeUrl = sanitizeBat(url);

		let cmd = `set "HUJI_OUT=${outputPath}"\r\n`;
		cmd += `ffmpeg -n -i "${safeUrl}" -c copy "%HUJI_OUT%"\r\n`;

		cmd += `powershell -NoProfile -Command "if (Test-Path -LiteralPath $env:HUJI_OUT) { if ((Get-Item -LiteralPath $env:HUJI_OUT).Length -lt 100KB) { Remove-Item -LiteralPath $env:HUJI_OUT -Force; exit 1 } } else { exit 1 }"\r\n`;
		cmd += `if %errorlevel% neq 0 (\r\n`;
		cmd += `    echo.\r\n`;
		cmd += `    echo =======================================================\r\n`;
		cmd += `    echo ERROR: Download failed, corrupted, or DISK IS FULL!\r\n`;
		cmd += `    echo Stopping process to prevent empty files...\r\n`;
		cmd += `    echo =======================================================\r\n`;
		cmd += `    pause\r\n`;
		cmd += `    exit /b\r\n`;
		cmd += `)\r\n`;

		return cmd;
	}

	// Helper function to determine file extension based on URL and Content-Type
	function getExtension(url, contentType) {
		url = (url || "").toLowerCase();
		contentType = (contentType || "").toLowerCase();

		if (contentType.includes("pdf")) return ".pdf";
		if (contentType.includes("mp4") || contentType.includes("video"))
			return ".mp4";
		if (
			contentType.includes("word") ||
			contentType.includes("document") ||
			contentType.includes("wordprocessingml")
		)
			return ".docx";
		if (
			contentType.includes("powerpoint") ||
			contentType.includes("presentation") ||
			contentType.includes("presentationml")
		)
			return ".pptx";
		if (
			contentType.includes("excel") ||
			contentType.includes("sheet") ||
			contentType.includes("spreadsheetml")
		)
			return ".xlsx";
		if (contentType.includes("zip")) return ".zip";
		if (contentType.includes("text/plain")) return ".txt";

		const match = url.match(/\.([a-z0-9]+)(?:\?|#|$)/i);
		if (match && match[1] !== "php") return `.${match[1]}`;
		return "";
	}

	// Fetch with retry mechanism to prevent network drops during bulk operations
	async function fetchWithRetry(url, retries = 3) {
		for (let i = 0; i < retries; i++) {
			try {
				const response = await fetch(url);
				if (!response.ok)
					throw new Error(`HTTP Error ${response.status}`);
				return await response.text();
			} catch (err) {
				if (i === retries - 1) throw err;
				await new Promise((r) => setTimeout(r, 1000));
			}
		}
	}

	// Internal UI bridge helpers
	function setScanningStatus(text) {
		if (isAborted) return;
		ui.onScanningStatus?.(text);
	}

	function startDownloadPhaseUI() {
		if (isAborted) return;
		ui.onDownloadPhaseStart?.();
	}

	function updateProgress(text) {
		if (isAborted) return;
		completedTasks++;
		ui.onProgress?.(completedTasks, totalTasks, text);
	}

	function finishProcess(msg, statusType = "") {
		isRunning = false;
		ui.onFinish?.(msg, statusType);
	}

	function handleAbortExit() {
		if (isDiskFull) {
			finishProcess("הדיסק מלא! ההורדה נעצרה אוטומטית.", "error");
		} else {
			finishProcess("ההורדה נעצרה על ידי המשתמש.", "error");
		}
	}

	// Ensure proper tracking of failed downloads and immediate stop on Disk Full
	async function handleDownload(urlToDownload, filename, originalUrl = "") {
		const res = await new Promise((resolve) => {
			chrome.runtime.sendMessage(
				{
					action: "downloadFile",
					url: urlToDownload,
					filename: filename,
				},
				(response) => resolve(response)
			);
		});

		if (!res || !res.success) {
			if (res && (res.diskFull || res.error === "FILE_NO_SPACE")) {
				isDiskFull = true;
				isAborted = true;
				chrome.runtime.sendMessage({ action: "cancelActiveDownloads" });
				ui.onNotice?.(
					"נגמר המקום בדיסק! ההורדה נעצרה אוטומטית כדי למנוע קבצים פגומים. פנו מקום בדיסק ונסו שוב.",
					"warning"
				);
				finishProcess("הדיסק מלא! ההורדה נעצרה אוטומטית.", "error");
				return { success: false, diskFull: true };
			}

			if (res && res.canceled && isAborted) {
				return { success: false, canceled: true };
			}

			let logUrl = originalUrl || urlToDownload;
			if (logUrl.startsWith("data:"))
				logUrl = "Generated Text/HTML Document";

			failedDownloads.push({
				filename: filename,
				url: logUrl,
				error: res ? res.error : "Unknown Extension Error",
			});
			return { success: false };
		}

		return { success: true };
	}

	// Main scraping and downloading logic
	async function scrapeAndDownload(selectionData = null) {
		let courseName = document.querySelector("h1")
			? document
					.querySelector("h1")
					.innerText.trim()
					.replace(/[\/\\?%*:|"<>]/g, "-")
					.replace(/\.+$/, "")
					.trim()
			: "HUJI_Course";

		const courseFolderName = `Moodle_${courseName}_${Date.now()}`;

		let panoptoLinksToProcess = [];
		let sectionsToProcess = [];

		// Determine scanning path based on user selection (Download All vs. Custom Selection)
		if (selectionData !== null) {
			panoptoLinksToProcess = selectionData.panopto;
			sectionsToProcess = selectionData.sections;
		} else {
			const panoptoNodes = document.querySelectorAll(
				'.block_panopto a[href*="Viewer.aspx"], .panopto-completed-container a'
			);
			for (let i = 0; i < panoptoNodes.length; i++) {
				panoptoLinksToProcess.push({
					element: panoptoNodes[i],
					index: i,
					total: panoptoNodes.length,
				});
			}

			const sectionNodes = document.querySelectorAll("h3.sectionname a");
			for (let i = 0; i < sectionNodes.length; i++) {
				sectionsToProcess.push({
					title: sectionNodes[i].innerText.trim(),
					url: sectionNodes[i].href,
					originalIndex: i,
				});
			}
		}

		if (
			sectionsToProcess.length === 0 &&
			panoptoLinksToProcess.length === 0
		) {
			finishProcess("לא נמצאו פריטים להורדה בעמוד זה.");
			return;
		}

		// =========================================================================
		// PHASE 1: Pre-scan all selected course sections so progress bar is exact
		// =========================================================================
		const scannedSections = [];
		let totalSectionLinks = 0;

		for (let sIndex = 0; sIndex < sectionsToProcess.length; sIndex++) {
			if (isAborted) return handleAbortExit();

			const section = sectionsToProcess[sIndex];
			const safeSectionTitle = section.title
				.replace(/[\/\\?%*:|"<>]/g, "-")
				.replace(/\.+$/, "")
				.trim();
			const sectionFolder = `(${
				section.originalIndex + 1
			}) ${safeSectionTitle}`;

			setScanningStatus(
				`סורק יחידה ${sIndex + 1} מתוך ${
					sectionsToProcess.length
				}: ${safeSectionTitle}`
			);

			let sectionHtml;
			try {
				sectionHtml = await fetchWithRetry(section.url);
			} catch (error) {
				failedDownloads.push({
					filename: `Section: ${safeSectionTitle}`,
					url: section.url,
					error: `Failed to load section page after 3 retries: ${error.message}`,
				});
				continue;
			}

			const doc = new DOMParser().parseFromString(
				sectionHtml,
				"text/html"
			);

			const linkElements = doc.querySelectorAll(
				".modtype_resource a, .modtype_url a, .modtype_videostream a, .modtype_folder a, .modtype_page a, .modtype_quiz a, .modtype_question a, .modtype_questionnaire a, .modtype_forum a, .modtype_lti a"
			);

			const validLinks = Array.from(linkElements).filter(
				(a) =>
					!a.closest(".modtype_zoom") && !a.href.includes("mod/zoom/")
			);

			totalSectionLinks += validLinks.length;
			scannedSections.push({
				sectionFolder,
				validLinks,
			});
		}

		// =========================================================================
		// PHASE 2: Accurate progress tracking & downloading
		// =========================================================================
		totalTasks = panoptoLinksToProcess.length + totalSectionLinks;
		completedTasks = 0;
		startDownloadPhaseUI();

		if (totalTasks === 0) {
			finishProcess("לא נמצאו קבצים להורדה ביחידות שנסרקו.");
			return;
		}

		let batContent = generateBatHeader();

		let foundAnyPanoptoStream = false;

		// --- Step 1: Process Panopto Recordings ---
		if (panoptoLinksToProcess.length > 0) {
			for (let i = 0; i < panoptoLinksToProcess.length; i++) {
				if (isAborted) return handleAbortExit();

				const item = panoptoLinksToProcess[i];
				const a = item.element;

				let rawText =
					a.innerText ||
					a.textContent ||
					a.getAttribute("title") ||
					a.getAttribute("alt") ||
					"";
				let cleanTitle = rawText
					.replace(/[\r\n]+/g, " ")
					.trim()
					.replace(/[\/\\?%*:|"<>]/g, "-")
					.replace(/\.+$/, "")
					.trim();

				if (!cleanTitle) cleanTitle = `Recording`;

				const recordingNumber = item.total - item.index;
				const recordingFolderName = `(${recordingNumber}) ${cleanTitle}`;
				const mainPanoptoFolder = "Panopto Recordings";

				setScanningStatus(`מאתר ומוריד הקלטה: ${recordingFolderName}`);

				try {
					const bgResponse = await new Promise((resolve) => {
						chrome.runtime.sendMessage(
							{ action: "fetchPanoptoStreams", url: a.href },
							(res) => resolve(res)
						);
					});

					const resolvedStreams =
						bgResponse &&
						bgResponse.success &&
						Array.isArray(bgResponse.resolvedStreams) &&
						bgResponse.resolvedStreams.length > 0
							? bgResponse.resolvedStreams
							: bgResponse &&
							  bgResponse.success &&
							  Array.isArray(bgResponse.streams)
							? [...new Set(bgResponse.streams)].map(
									(m3u8Url) => ({
										m3u8Url,
										directUrl: null,
										mode: "bat",
									})
							  )
							: [];

					if (resolvedStreams.length > 0) {
						const safeMainFolder = sanitizeBat(mainPanoptoFolder);
						const safeRecFolder = sanitizeBat(recordingFolderName);
						let addedBatHeaderForRec = false;

						for (let idx = 0; idx < resolvedStreams.length; idx++) {
							if (isAborted) return handleAbortExit();

							const stream = resolvedStreams[idx];
							const streamSuffix =
								idx === 0
									? "Camera"
									: idx === 1
									? "Screen"
									: `Stream_${idx + 1}`;

							if (stream.mode === "direct" && stream.directUrl) {
								setScanningStatus(
									`מוריד ישירות: ${recordingFolderName} (${streamSuffix})`
								);
								const directFilename = `${courseFolderName}/${mainPanoptoFolder}/${recordingFolderName}/${streamSuffix}.mp4`;
								const dlRes = await handleDownload(
									stream.directUrl,
									directFilename,
									a.href
								);
								if (dlRes && dlRes.diskFull) return;
								if (isAborted) return handleAbortExit();
							} else {
								// Ultimate fallback: append to .bat script only if direct MP4 is unavailable
								foundAnyPanoptoStream = true;
								if (!addedBatHeaderForRec) {
									batContent += `REM ${safeRecFolder}\r\n`;
									batContent += `if not exist "%~dp0${safeMainFolder}\\${safeRecFolder}" mkdir "%~dp0${safeMainFolder}\\${safeRecFolder}"\r\n`;
									addedBatHeaderForRec = true;
								}
								const outputPath = `%~dp0${safeMainFolder}\\${safeRecFolder}\\${streamSuffix}.mp4`;
								batContent += generateSafeFfmpegCommand(
									stream.m3u8Url,
									outputPath
								);
							}
						}
					} else {
						const txtContent = `Recording Name: ${cleanTitle}\n\nDirect Panopto Link:\n${a.href}`;
						const dlRes = await handleDownload(
							`data:text/plain;charset=utf-8,${encodeURIComponent(
								txtContent
							)}`,
							`${courseFolderName}/${mainPanoptoFolder}/${recordingFolderName}/Link.txt`,
							a.href
						);
						if (dlRes && dlRes.diskFull) return;
					}
				} catch (e) {
					const txtContent = `Recording Name: ${cleanTitle}\n\nDirect Panopto Link:\n${a.href}`;
					const dlRes = await handleDownload(
						`data:text/plain;charset=utf-8,${encodeURIComponent(
							txtContent
						)}`,
						`${courseFolderName}/${mainPanoptoFolder}/${recordingFolderName}/Link.txt`,
						a.href
					);
					if (dlRes && dlRes.diskFull) return;
				}

				if (isAborted) return handleAbortExit();
				updateProgress(recordingFolderName);
				await new Promise((r) => setTimeout(r, 400));
			}
		}

		if (foundAnyPanoptoStream && !isAborted) {
			batContent +=
				"\r\necho.\r\necho All Panopto recordings have been successfully processed!\r\npause\r\n";
			const dlRes = await handleDownload(
				`data:application/x-bat;charset=utf-8,${encodeURIComponent(
					batContent
				)}`,
				`${courseFolderName}/Download_Panopto_Recordings.bat`
			);
			if (dlRes && dlRes.diskFull) return;
		}

		// --- Step 2: Process Pre-Scanned Course Sections ---
		for (let sIndex = 0; sIndex < scannedSections.length; sIndex++) {
			if (isAborted) return handleAbortExit();

			const { sectionFolder, validLinks } = scannedSections[sIndex];

			for (let fIndex = 0; fIndex < validLinks.length; fIndex++) {
				if (isAborted) return handleAbortExit();

				const a = validLinks[fIndex];
				let cloneA = a.cloneNode(true);
				cloneA
					.querySelectorAll(".accesshide")
					.forEach((node) => node.remove());

				let rawTitle =
					cloneA.getAttribute("title") ||
					cloneA.innerText ||
					cloneA.textContent ||
					"";
				let cleanTitle = rawTitle
					.replace(/[\r\n]+/g, " ")
					.trim()
					.replace(/[\/\\?%*:|"<>]/g, "-")
					.replace(/\.+$/, "")
					.trim();

				if (!cleanTitle) cleanTitle = `File_${fIndex + 1}`;

				const baseName = `(${fIndex + 1}) ${cleanTitle}`;

				const isFolder = !!a.closest(".modtype_folder");
				const isPage = !!a.closest(".modtype_page");
				const isQuiz = !!a.closest(".modtype_quiz");
				const isQuestion = !!a.closest(".modtype_question");
				const isQuestionnaire = !!a.closest(".modtype_questionnaire");
				const isForum = !!a.closest(".modtype_forum");
				const isLti = !!a.closest(".modtype_lti");
				const isUrl = !!a.closest(".modtype_url");
				const isResource = a.href.includes("mod/resource/view.php");

				if (isLti) {
					// Handling External Tools (LTI)
					const ltiLink =
						a.href && a.href.includes("mod/lti/launch.php")
							? a.href
							: a.href.replace(
									"mod/lti/view.php",
									"mod/lti/launch.php"
							  );
					const txtContent = `External Learning Tool: ${cleanTitle}\n\nPlease access this resource directly via Moodle:\n${ltiLink}\n\n(This is a secure external tool link and cannot be downloaded directly.)`;
					const downloadUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(
						txtContent
					)}`;
					const finalFilename = `${courseFolderName}/${sectionFolder}/${baseName}.txt`;
					await handleDownload(downloadUrl, finalFilename, a.href);
				} else if (isFolder) {
					try {
						const folderHtml = await fetchWithRetry(a.href);
						const folderDoc = new DOMParser().parseFromString(
							folderHtml,
							"text/html"
						);

						// HUJI specific download folder button (ZIP)
						const downloadForm = folderDoc.querySelector(
							'form[action*="download_folder.php"]'
						);
						if (downloadForm) {
							const action = downloadForm.getAttribute("action");
							const idInput =
								downloadForm.querySelector('input[name="id"]');
							if (idInput) {
								const zipUrl = `${action}?id=${idInput.value}`;
								const finalFilename = `${courseFolderName}/${sectionFolder}/${baseName}.zip`;
								await handleDownload(
									zipUrl,
									finalFilename,
									a.href
								);
							}
						} else {
							// Safe fallback for individual folder files
							const folderFiles =
								folderDoc.querySelectorAll(".fp-filename a");
							for (let i = 0; i < folderFiles.length; i++) {
								if (isAborted) break;
								const fileLink = folderFiles[i];
								const fileName = fileLink.innerText
									.trim()
									.replace(/[\/\\?%*:|"<>]/g, "-")
									.replace(/\.+$/, "")
									.trim();

								const finalFilename = `${courseFolderName}/${sectionFolder}/${baseName}/${fileName}`;
								await handleDownload(
									fileLink.href +
										(fileLink.href.includes("?")
											? "&"
											: "?") +
										"forcedownload=1",
									finalFilename,
									fileLink.href
								);
								await new Promise((r) => setTimeout(r, 600));
							}
						}
					} catch (err) {
						failedDownloads.push({
							filename: `Folder contents: ${baseName}`,
							url: a.href,
							error: `Failed to parse folder after retries: ${err.message}`,
						});
					}
				} else if (
					isPage ||
					isQuiz ||
					isQuestion ||
					isQuestionnaire ||
					isForum
				) {
					try {
						const pageHtml = await fetchWithRetry(a.href);
						const pageDoc = new DOMParser().parseFromString(
							pageHtml,
							"text/html"
						);

						let downloadUrl = null;
						let ext = "";
						let handledSpecial = false;

						const iframeNode = pageDoc.querySelector("iframe");
						if (iframeNode && iframeNode.src) {
							const cleanSrc = cleanIframeUrl(iframeNode.src);
							const txtContent = `Resource Name: ${cleanTitle}\n\nExtracted Source Link:\n${cleanSrc}`;
							downloadUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(
								txtContent
							)}`;
							ext = ".txt";
							handledSpecial = true;
						}

						if (
							!handledSpecial &&
							(isPage || isQuestionnaire || isForum)
						) {
							let fileUrl = null;
							const videoNode = pageDoc.querySelector(
								"video source, video"
							);
							if (videoNode)
								fileUrl = videoNode.src || videoNode.currentSrc;

							if (!fileUrl) {
								const mp4Match = pageHtml.match(
									/(https:\/\/[^\s"'<>]+\.mp4)/
								);
								if (mp4Match) fileUrl = mp4Match[1];
							}

							if (fileUrl) {
								ext = ".mp4";
								downloadUrl =
									fileUrl +
									(fileUrl.includes("?") ? "&" : "?") +
									"forcedownload=1";
								handledSpecial = true;
							}
						}

						if (!handledSpecial) {
							const mainContent =
								pageDoc.querySelector('[role="main"]') ||
								pageDoc.querySelector("#region-main") ||
								pageDoc.body;
							const cleanHtml = `
								<!DOCTYPE html>
								<html lang="he" dir="rtl">
								<head>
									<meta charset="utf-8">
									<title>${cleanTitle}</title>
									<style>
										body { font-family: 'Segoe UI', 'Heebo', system-ui, sans-serif; padding: 40px; max-width: 820px; margin: 0 auto; line-height: 1.7; color: #1e293b; background: #f8fafc; direction: rtl; }
										.card { background: #ffffff; padding: 32px; border-radius: 16px; border: 1px solid #e2e8f0; box-shadow: 0 4px 20px rgba(15, 23, 42, 0.05); }
										h1 { color: #4338ca; border-bottom: 2px solid #e0e7ff; padding-bottom: 12px; margin-top: 0; }
										img { max-width: 100%; height: auto; border-radius: 10px; margin-top: 10px; }
										a { color: #0d9488; text-decoration: none; font-weight: 500; }
										a:hover { text-decoration: underline; }
										.activity-header { display: none; }
									</style>
								</head>
								<body>
									<div class="card">
										<h1>${cleanTitle}</h1>
										${mainContent ? mainContent.innerHTML : "<p>לא נמצא תוכן בעמוד זה.</p>"}
									</div>
								</body>
								</html>
							`;
							downloadUrl = `data:text/html;charset=utf-8,${encodeURIComponent(
								cleanHtml
							)}`;
							ext = ".html";
						}

						const finalFilename = `${courseFolderName}/${sectionFolder}/${baseName}${ext}`;
						await handleDownload(
							downloadUrl,
							finalFilename,
							a.href
						);
					} catch (e) {
						failedDownloads.push({
							filename: `Page/Forum content: ${baseName}`,
							url: a.href,
							error: `Failed to fetch page after retries: ${e.message}`,
						});
					}
				} else if (isUrl) {
					// Handling modtype_url components
					let finalLinkToSave = a.href;

					try {
						const bgResponse = await new Promise((resolve) => {
							chrome.runtime.sendMessage(
								{ action: "resolveRedirect", url: a.href },
								resolve
							);
						});

						if (bgResponse && bgResponse.success) {
							finalLinkToSave = bgResponse.finalUrl;

							if (finalLinkToSave.includes("mod/url/view.php")) {
								const html = await fetchWithRetry(a.href);
								const innerDoc =
									new DOMParser().parseFromString(
										html,
										"text/html"
									);

								let extractedLink = null;

								const iframeNode =
									innerDoc.querySelector("iframe");
								if (iframeNode && iframeNode.src) {
									extractedLink = iframeNode.src;
								}

								if (!extractedLink) {
									const urlLink = innerDoc.querySelector(
										".urlworkaround a, .resourceworkaround a"
									);
									if (urlLink && urlLink.href)
										extractedLink = urlLink.href;
								}

								if (!extractedLink) {
									const onclickLinks =
										innerDoc.querySelectorAll("[onclick]");
									for (let l of onclickLinks) {
										const onclickValue =
											l.getAttribute("onclick");
										if (
											onclickValue &&
											onclickValue.includes(
												"location.href"
											)
										) {
											const match = onclickValue.match(
												/location\.href\s*=\s*['"]([^'"]+)['"]/
											);
											if (match && match[1]) {
												extractedLink = match[1];
												break;
											}
										}
									}
								}

								if (!extractedLink) {
									const externalLinks =
										innerDoc.querySelectorAll(
											'div[role="main"] a'
										);
									for (let l of externalLinks) {
										if (
											l.href &&
											!l.href.includes(
												"mod/url/view.php"
											) &&
											l.href.startsWith("http")
										) {
											extractedLink = l.href;
											break;
										}
									}
								}

								if (extractedLink) {
									finalLinkToSave = extractedLink;
								}
							}

							const cleanExtracted =
								cleanIframeUrl(finalLinkToSave);

							if (
								cleanExtracted.includes("panopto") ||
								cleanExtracted.includes("Viewer.aspx")
							) {
								try {
									const panoptoBg = await new Promise(
										(resolve) => {
											chrome.runtime.sendMessage(
												{
													action: "fetchPanoptoStreams",
													url: cleanExtracted,
												},
												(res) => resolve(res)
											);
										}
									);

									const resolvedSectionStreams =
										panoptoBg &&
										panoptoBg.success &&
										Array.isArray(
											panoptoBg.resolvedStreams
										) &&
										panoptoBg.resolvedStreams.length > 0
											? panoptoBg.resolvedStreams
											: panoptoBg &&
											  panoptoBg.success &&
											  Array.isArray(panoptoBg.streams)
											? [
													...new Set(
														panoptoBg.streams
													),
											  ].map((m3u8Url) => ({
													m3u8Url,
													directUrl: null,
													mode: "bat",
											  }))
											: [];

									if (resolvedSectionStreams.length > 0) {
										let singleBatContent =
											generateBatHeader();
										const safeRecFolder =
											sanitizeBat(cleanTitle);
										let hasSectionBatFallback = false;

										for (
											let idx = 0;
											idx < resolvedSectionStreams.length;
											idx++
										) {
											if (isAborted)
												return handleAbortExit();

											const stream =
												resolvedSectionStreams[idx];
											const streamSuffix =
												idx === 0
													? "Camera"
													: idx === 1
													? "Screen"
													: `Stream_${idx + 1}`;

											if (
												stream.mode === "direct" &&
												stream.directUrl
											) {
												setScanningStatus(
													`מוריד הקלטה ישירות: ${baseName} (${streamSuffix})`
												);
												const directFilename = `${courseFolderName}/${sectionFolder}/${baseName}/${streamSuffix}.mp4`;
												const dlRes =
													await handleDownload(
														stream.directUrl,
														directFilename,
														a.href
													);
												if (dlRes && dlRes.diskFull)
													return;
												if (isAborted)
													return handleAbortExit();
											} else {
												if (!hasSectionBatFallback) {
													singleBatContent += `REM ${safeRecFolder}\r\n`;
													singleBatContent += `if not exist "%~dp0${safeRecFolder}" mkdir "%~dp0${safeRecFolder}"\r\n`;
													hasSectionBatFallback = true;
												}
												const outputPath = `%~dp0${safeRecFolder}\\${streamSuffix}.mp4`;
												singleBatContent +=
													generateSafeFfmpegCommand(
														stream.m3u8Url,
														outputPath
													);
											}
										}

										if (
											hasSectionBatFallback &&
											!isAborted
										) {
											const downloadUrl = `data:application/x-bat;charset=utf-8,${encodeURIComponent(
												singleBatContent
											)}`;
											const finalFilename = `${courseFolderName}/${sectionFolder}/${baseName}.bat`;
											await handleDownload(
												downloadUrl,
												finalFilename,
												a.href
											);
										}
									} else {
										throw new Error(
											"No Panopto streams found"
										);
									}
								} catch (panoptoErr) {
									const txtContent = `Resource Name: ${cleanTitle}\n\nSource URL:\n${cleanExtracted}`;
									const downloadUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(
										txtContent
									)}`;
									const finalFilename = `${courseFolderName}/${sectionFolder}/${baseName}.txt`;
									await handleDownload(
										downloadUrl,
										finalFilename,
										a.href
									);
								}
							} else {
								const txtContent = `Resource Name: ${cleanTitle}\n\nSource URL:\n${cleanExtracted}`;
								const downloadUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(
									txtContent
								)}`;
								const finalFilename = `${courseFolderName}/${sectionFolder}/${baseName}.txt`;
								await handleDownload(
									downloadUrl,
									finalFilename,
									a.href
								);
							}
						} else {
							throw new Error("Background resolution failed");
						}
					} catch (e) {
						const txtContent = `Resource Name: ${cleanTitle}\n\nURL:\n${a.href}`;
						const downloadUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(
							txtContent
						)}`;
						const finalFilename = `${courseFolderName}/${sectionFolder}/${baseName}.txt`;
						await handleDownload(
							downloadUrl,
							finalFilename,
							a.href
						);
					}
				} else {
					// Handling standard resources (PDFs, PPTs, etc.)
					let fetchUrl = a.href;

					if (isResource) {
						fetchUrl +=
							(fetchUrl.includes("?") ? "&" : "?") + "redirect=1";
					}

					let downloadUrl = fetchUrl;
					let ext = "";
					let contentType = "";
					let finalUrl = fetchUrl;

					try {
						const controller = new AbortController();
						const res = await fetch(fetchUrl, {
							signal: controller.signal,
						});
						contentType = res.headers.get("content-type") || "";
						finalUrl = res.url;
						ext = getExtension(finalUrl, contentType);
						controller.abort();
					} catch (err) {}

					if (contentType.includes("text/html") && !ext) {
						try {
							const html = await fetchWithRetry(fetchUrl);
							const innerDoc = new DOMParser().parseFromString(
								html,
								"text/html"
							);

							const iframeNode = innerDoc.querySelector("iframe");
							if (iframeNode && iframeNode.src) {
								const cleanSrc = cleanIframeUrl(iframeNode.src);
								const txtContent = `Resource Name: ${cleanTitle}\n\nExtracted Source Link:\n${cleanSrc}`;
								downloadUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(
									txtContent
								)}`;
								ext = ".txt";
							} else {
								let fileUrl = null;
								const videoNode = innerDoc.querySelector(
									"video source, video"
								);
								if (videoNode)
									fileUrl =
										videoNode.src || videoNode.currentSrc;

								if (!fileUrl) {
									const mp4Match = html.match(
										/(https:\/\/[^\s"'<>]+\.mp4)/
									);
									if (mp4Match) fileUrl = mp4Match[1];
								}

								if (fileUrl) {
									ext = ".mp4";
									downloadUrl =
										fileUrl +
										(fileUrl.includes("?") ? "&" : "?") +
										"forcedownload=1";
								}
							}
						} catch (e) {
							failedDownloads.push({
								filename: `HTML Resource: ${baseName}`,
								url: fetchUrl,
								error: `Failed to extract HTML resource after retries: ${e.message}`,
							});
						}
					} else {
						downloadUrl = finalUrl;
						if (
							!downloadUrl.includes("forcedownload=1") &&
							!downloadUrl.startsWith("data:")
						) {
							downloadUrl +=
								(downloadUrl.includes("?") ? "&" : "?") +
								"forcedownload=1";
						}
					}

					if (!ext && a.closest(".modtype_videostream")) ext = ".mp4";
					if (!ext && isResource) ext = ".pdf";

					if (!ext) {
						const txtContent = `Resource Name: ${cleanTitle}\n\nURL:\n${a.href}`;
						downloadUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(
							txtContent
						)}`;
						ext = ".txt";
					}

					const finalFilename = `${courseFolderName}/${sectionFolder}/${baseName}${ext}`;
					await handleDownload(downloadUrl, finalFilename, a.href);
				}

				if (isAborted) return handleAbortExit();
				updateProgress(baseName);
				await new Promise((r) => setTimeout(r, 600));
			}
		}

		// Finalize process and generate error logs if necessary
		if (!isAborted) {
			completedTasks = totalTasks;
			ui.onSetProgressFull?.();

			if (failedDownloads.length > 0) {
				let logContent =
					"HUJI Moodle Downloader - Failed Downloads Log\r\n";
				logContent += `Date: ${new Date().toLocaleString()}\r\n`;
				logContent +=
					"=================================================\r\n\r\n";

				failedDownloads.forEach((fail) => {
					logContent += `File: ${fail.filename}\r\n`;
					logContent += `URL:  ${fail.url}\r\n`;
					logContent += `Error: ${fail.error}\r\n`;
					logContent +=
						"-------------------------------------------------\r\n";
				});

				await handleDownload(
					`data:text/plain;charset=utf-8,${encodeURIComponent(
						logContent
					)}`,
					`${courseFolderName}/Failed_Downloads_Log.txt`
				);

				finishProcess(
					`הסתיים עם ${failedDownloads.length} שגיאות — בדקו את קובץ הלוג.`,
					"error"
				);
			} else {
				finishProcess("ההורדה הושלמה בהצלחה!", "success");
			}
		}
	}

	// Public API exposed to content.js
	window.HujiMoodleDownloader = {
		isRunning() {
			return isRunning;
		},
		async start(selectionData, uiCallbacks = {}) {
			if (isRunning) return;
			isAborted = false;
			isDiskFull = false;
			isRunning = true;
			failedDownloads = [];
			ui = uiCallbacks;

			ui.onStart?.();
			try {
				await scrapeAndDownload(selectionData);
			} catch (err) {
				finishProcess("אירעה שגיאה לא צפויה בתהליך ההורדה.", "error");
			}
		},
		abort() {
			isAborted = true;
			chrome.runtime.sendMessage({ action: "cancelActiveDownloads" });
		},
	};
})();