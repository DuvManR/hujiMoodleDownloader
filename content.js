// =========================================================================
// HUJI Toolkit — General Floating Widget UI (Shadow DOM)
// Coordinates Moodle Downloader (moodle_downloader.js) & MyHUJI Calendar
// =========================================================================
(() => {
	// Guard against duplicate script injection
	if (window.__hujiMoodleDownloaderLoaded) return;
	window.__hujiMoodleDownloaderLoaded = true;

	let widgetShadow = null;
	let noticeTimeoutId = null;

	// Helper to query elements inside the isolated Shadow DOM
	function getEl(id) {
		return widgetShadow ? widgetShadow.getElementById(id) : null;
	}

	chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
		if (request.action === "toggleGUI") {
			createOrToggleGUI();
		}
	});

	// Check GitHub manifest.json via background worker and show update banner if newer version exists
	function checkAndRenderUpdateBanner() {
		try {
			chrome.runtime.sendMessage({ action: "checkUpdate" }, (res) => {
				if (chrome.runtime.lastError || !res || !res.hasUpdate) return;

				const banner = getEl("huji-update-banner");
				const versionText = getEl("huji-update-version-text");
				const updateLink = getEl("huji-update-link");
				if (!banner || !versionText || !updateLink) return;

				versionText.textContent = `זמינה גרסה חדשה (v${res.latestVersion})!`;
				updateLink.href = res.portalUrl;
				banner.classList.add("visible");
			});
		} catch (e) {}
	}

	// Inline notification helper (replaces browser alert() popups)
	function showInlineNotice(message, type = "warning") {
		const banner = getEl("huji-inline-notice");
		if (!banner) return;

		banner.textContent = message;
		banner.className = `inline-notice visible ${type}`;

		if (noticeTimeoutId) clearTimeout(noticeTimeoutId);
		noticeTimeoutId = setTimeout(() => {
			banner.classList.remove("visible");
		}, 4000);
	}

	// Update live counter on the "Download Selected" button
	function updateSelectedCounter() {
		if (!widgetShadow) return;
		const panoptoChecked = widgetShadow.querySelectorAll(
			".huji-panopto-checkbox:checked"
		).length;
		const sectionsChecked = widgetShadow.querySelectorAll(
			".huji-section-checkbox:checked"
		).length;
		const total = panoptoChecked + sectionsChecked;

		const btnText = getEl("huji-download-selected-text");
		if (btnText) {
			btnText.textContent =
				total > 0 ? `הורד נבחרים (${total})` : "הורד נבחרים";
		}
	}

	// UI callback object passed into window.HujiMoodleDownloader.start()
	function getMoodleUiCallbacks() {
		return {
			onStart() {
				getEl("huji-start-btn").disabled = true;
				getEl("huji-select-btn").disabled = true;
				getEl("huji-stop-btn").disabled = false;

				const fill = getEl("huji-progress-fill");
				fill.style.width = "0%";
				fill.classList.add("indeterminate");

				const statusEl = getEl("huji-status-text");
				statusEl.className = "status-text";
				statusEl.textContent = "מתחיל סריקה...";

				getEl("huji-phase-label").textContent =
					"שלב 1/2: סורק מבנה קורס";
				getEl("huji-percent-label").textContent = "...";
			},
			onScanningStatus(text) {
				const statusEl = getEl("huji-status-text");
				if (statusEl) statusEl.textContent = text;
			},
			onDownloadPhaseStart() {
				const fill = getEl("huji-progress-fill");
				fill.classList.remove("indeterminate");
				fill.style.width = "0%";
				getEl("huji-phase-label").textContent = "שלב 2/2: מוריד קבצים";
				getEl("huji-percent-label").textContent = "0%";
			},
			onProgress(completed, total, text) {
				const percent =
					total === 0
						? 0
						: Math.min(Math.round((completed / total) * 100), 100);
				getEl("huji-progress-fill").style.width = percent + "%";
				getEl("huji-percent-label").textContent = `${percent}%`;
				getEl(
					"huji-status-text"
				).textContent = `(${completed}/${total}) ${text}`;
			},
			onSetProgressFull() {
				const fill = getEl("huji-progress-fill");
				if (fill) fill.style.width = "100%";
			},
			onNotice(message, type) {
				showInlineNotice(message, type);
			},
			onFinish(msg, statusType = "") {
				const fill = getEl("huji-progress-fill");
				fill.classList.remove("indeterminate");

				const statusEl = getEl("huji-status-text");
				statusEl.className = `status-text ${statusType}`.trim();
				statusEl.textContent = msg;

				if (statusType === "success") {
					getEl("huji-phase-label").textContent = "הושלם בהצלחה";
					getEl("huji-percent-label").textContent = "100%";
				} else if (statusType === "error") {
					getEl("huji-phase-label").textContent =
						"התהליך נעצר / הסתיים עם שגיאות";
				} else {
					getEl("huji-phase-label").textContent = "מוכן להורדה";
				}

				getEl("huji-start-btn").disabled = false;
				getEl("huji-select-btn").disabled = false;
				getEl("huji-stop-btn").disabled = true;
			},
		};
	}

	// Initialize or toggle the floating GUI widget inside an isolated Shadow DOM
	function createOrToggleGUI() {
		let host = document.getElementById("huji-downloader-host");
		if (host) {
			const isHidden = host.style.display === "none";
			host.style.display = isHidden ? "block" : "none";
			if (isHidden) checkAndRenderUpdateBanner();
			return;
		}

		host = document.createElement("div");
		host.id = "huji-downloader-host";
		Object.assign(host.style, {
			position: "fixed",
			bottom: "28px",
			left: "28px",
			zIndex: "2147483646",
			display: "block",
		});

		widgetShadow = host.attachShadow({ mode: "open" });

		const currentVersion = chrome.runtime.getManifest().version;

		widgetShadow.innerHTML = `
			<style>
				:host {
					all: initial;
					font-family: 'Segoe UI', 'Heebo', system-ui, -apple-system, sans-serif;
				}
				* {
					box-sizing: border-box;
				}
				.widget-card {
					direction: rtl;
					width: 370px;
					max-width: calc(100vw - 32px);
					background: rgba(255, 255, 255, 0.96);
					backdrop-filter: blur(16px);
					-webkit-backdrop-filter: blur(16px);
					border-radius: 20px;
					box-shadow: 0 20px 45px -10px rgba(15, 23, 42, 0.22), 0 0 0 1px rgba(226, 232, 240, 0.9);
					padding: 20px;
					color: #0f172a;
					font-family: 'Segoe UI', 'Heebo', system-ui, -apple-system, sans-serif;
					animation: slideUp 0.25s cubic-bezier(0.16, 1, 0.3, 1);
				}
				@keyframes slideUp {
					from { opacity: 0; transform: translateY(14px) scale(0.98); }
					to { opacity: 1; transform: translateY(0) scale(1); }
				}

				/* Header */
				.header {
					display: flex;
					align-items: center;
					justify-content: space-between;
					padding-bottom: 14px;
					margin-bottom: 14px;
					border-bottom: 1px solid #e2e8f0;
				}
				.brand {
					display: flex;
					align-items: center;
					gap: 10px;
				}
				.brand-logo {
					width: 34px;
					height: 34px;
					border-radius: 10px;
					object-fit: cover;
					box-shadow: 0 2px 8px rgba(79, 70, 229, 0.2);
				}
				.brand-titles {
					display: flex;
					flex-direction: column;
				}
				.brand-title {
					margin: 0;
					font-size: 16px;
					font-weight: 700;
					color: #0f172a;
					line-height: 1.2;
				}
				.brand-subtitle {
					font-size: 11px;
					font-weight: 500;
					color: #64748b;
					margin-top: 2px;
				}
				.close-btn {
					background: #f1f5f9;
					border: 1px solid #e2e8f0;
					border-radius: 10px;
					width: 32px;
					height: 32px;
					display: flex;
					align-items: center;
					justify-content: center;
					cursor: pointer;
					color: #64748b;
					transition: all 0.2s ease;
				}
				.close-btn:hover {
					background: #fee2e2;
					border-color: #fecaca;
					color: #e11d48;
				}

				/* Tabs Bar (Segmented Control) */
				.tabs-bar {
					display: flex;
					gap: 6px;
					background: #f1f5f9;
					padding: 4px;
					border-radius: 12px;
					margin-bottom: 14px;
				}
				.tab-btn {
					flex: 1;
					display: inline-flex;
					align-items: center;
					justify-content: center;
					gap: 6px;
					border: none;
					background: transparent;
					color: #64748b;
					padding: 8px 10px;
					border-radius: 9px;
					font-family: inherit;
					font-size: 12.5px;
					font-weight: 600;
					cursor: pointer;
					transition: all 0.2s ease;
					outline: none;
				}
				.tab-btn:focus-visible {
					box-shadow: 0 0 0 2px rgba(79, 70, 229, 0.35);
				}
				.tab-btn:hover {
					color: #0f172a;
				}
				.tab-btn.active {
					background: #ffffff;
					color: #4338ca;
					box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
				}

				/* Update Available Banner */
				.update-banner {
					display: none;
					align-items: center;
					justify-content: space-between;
					gap: 10px;
					padding: 10px 12px;
					margin-bottom: 14px;
					border-radius: 12px;
					background: linear-gradient(135deg, #eef2ff 0%, #f0fdfa 100%);
					border: 1px solid #c7d2fe;
					color: #3730a3;
					font-size: 12.5px;
					font-weight: 600;
				}
				.update-banner.visible {
					display: flex;
					animation: slideUp 0.25s ease;
				}
				.update-banner-info {
					display: flex;
					align-items: center;
					gap: 7px;
					min-width: 0;
				}
				.update-link {
					background: #4f46e5;
					color: #ffffff;
					text-decoration: none;
					padding: 5px 10px;
					border-radius: 8px;
					font-size: 11.5px;
					font-weight: 600;
					white-space: nowrap;
					transition: background 0.2s ease;
				}
				.update-link:hover {
					background: #4338ca;
				}

				/* Inline Notice Banner */
				.inline-notice {
					display: none;
					font-size: 12.5px;
					font-weight: 500;
					padding: 10px 12px;
					border-radius: 12px;
					margin-bottom: 14px;
					line-height: 1.4;
				}
				.inline-notice.visible {
					display: block;
					animation: slideUp 0.2s ease;
				}
				.inline-notice.warning {
					background: #fffbeb;
					color: #b45309;
					border: 1px solid #fde68a;
				}
				.inline-notice.info {
					background: #eef2ff;
					color: #4338ca;
					border: 1px solid #c7d2fe;
				}

				/* Buttons */
				.btn-row {
					display: flex;
					gap: 10px;
					margin-bottom: 10px;
				}
				.btn {
					display: inline-flex;
					align-items: center;
					justify-content: center;
					gap: 7px;
					border: none;
					border-radius: 12px;
					padding: 11px 14px;
					font-family: inherit;
					font-size: 13.5px;
					font-weight: 600;
					cursor: pointer;
					transition: all 0.2s ease;
				}
				.btn:active:not(:disabled) {
					transform: scale(0.98);
				}
				.btn:disabled {
					opacity: 0.55;
					cursor: not-allowed;
				}
				.btn-primary {
					flex: 1;
					background: linear-gradient(135deg, #4f46e5 0%, #0d9488 100%);
					color: #ffffff;
					box-shadow: 0 6px 16px -4px rgba(79, 70, 229, 0.4);
				}
				.btn-primary:hover:not(:disabled) {
					filter: brightness(1.06);
					box-shadow: 0 8px 20px -4px rgba(79, 70, 229, 0.5);
				}
				.btn-secondary {
					flex: 1;
					background: #eef2ff;
					color: #4338ca;
					border: 1px solid #c7d2fe;
				}
				.btn-secondary:hover:not(:disabled) {
					background: #e0e7ff;
				}
				.btn-stop {
					width: 100%;
					background: #f8fafc;
					color: #64748b;
					border: 1px solid #e2e8f0;
					margin-bottom: 16px;
				}
				.btn-stop:not(:disabled) {
					background: #fff1f2;
					color: #e11d48;
					border-color: #fecdd3;
				}
				.btn-stop:hover:not(:disabled) {
					background: #ffe4e6;
				}
				.btn-success {
					flex: 2;
					background: linear-gradient(135deg, #0d9488 0%, #059669 100%);
					color: #ffffff;
					box-shadow: 0 6px 14px -4px rgba(13, 148, 136, 0.35);
				}
				.btn-success:hover:not(:disabled) {
					filter: brightness(1.05);
				}
				.btn-neutral {
					flex: 1;
					background: #f1f5f9;
					color: #475569;
					border: 1px solid #e2e8f0;
				}
				.btn-neutral:hover:not(:disabled) {
					background: #e2e8f0;
				}

				/* Selection View */
				#huji-selection-view {
					display: none;
					margin-bottom: 16px;
				}
				.selection-title {
					font-size: 13px;
					font-weight: 700;
					color: #334155;
					margin-bottom: 8px;
				}
				.selection-list {
					max-height: 270px;
					overflow-y: auto;
					background: #f8fafc;
					border: 1px solid #e2e8f0;
					border-radius: 14px;
					padding: 10px;
					margin-bottom: 12px;
					font-size: 13px;
					text-align: right;
				}
				.selection-list::-webkit-scrollbar {
					width: 6px;
				}
				.selection-list::-webkit-scrollbar-track {
					background: transparent;
				}
				.selection-list::-webkit-scrollbar-thumb {
					background: #cbd5e1;
					border-radius: 999px;
				}
				.group-header {
					display: flex;
					align-items: center;
					gap: 6px;
					font-weight: 700;
					font-size: 12.5px;
					margin-bottom: 6px;
					padding: 4px 6px;
					border-radius: 8px;
				}
				.group-header.panopto {
					color: #0f766e;
					background: #f0fdfa;
				}
				.group-header.sections {
					color: #4338ca;
					background: #eef2ff;
					margin-top: 12px;
				}
				.select-all-row {
					display: flex;
					align-items: center;
					gap: 8px;
					padding: 6px 8px;
					margin-bottom: 6px;
					font-weight: 600;
					font-size: 12.5px;
					color: #334155;
					border-bottom: 1px solid #e2e8f0;
					cursor: pointer;
				}
				.item-row {
					display: flex;
					align-items: flex-start;
					gap: 8px;
					padding: 6px 8px;
					border-radius: 8px;
					cursor: pointer;
					color: #1e293b;
					line-height: 1.35;
					transition: background 0.15s ease;
				}
				.item-row:hover {
					background: #e2e8f0;
				}
				.item-row input[type="checkbox"],
				.select-all-row input[type="checkbox"] {
					accent-color: #4f46e5;
					width: 15px;
					height: 15px;
					margin: 2px 0 0 0;
					cursor: pointer;
					flex-shrink: 0;
				}

				/* Progress Area */
				.progress-wrapper {
					background: #f8fafc;
					border: 1px solid #e2e8f0;
					border-radius: 14px;
					padding: 12px 14px;
				}
				.progress-header {
					display: flex;
					justify-content: space-between;
					align-items: center;
					font-size: 12px;
					margin-bottom: 8px;
				}
				.phase-label {
					font-weight: 600;
					color: #475569;
				}
				.percent-label {
					font-weight: 700;
					color: #4f46e5;
					font-variant-numeric: tabular-nums;
				}
				.progress-track {
					background: #e2e8f0;
					border-radius: 999px;
					height: 10px;
					overflow: hidden;
					margin-bottom: 8px;
					position: relative;
				}
				.progress-fill {
					background: linear-gradient(90deg, #4f46e5, #14b8a6);
					height: 100%;
					width: 0%;
					transition: width 0.35s ease-out;
					border-radius: 999px;
				}
				.progress-fill.indeterminate {
					width: 40% !important;
					animation: indeterminateSlide 1.3s infinite ease-in-out;
				}
				@keyframes indeterminateSlide {
					0% { transform: translateX(150%); }
					100% { transform: translateX(-250%); }
				}
				.status-text {
					font-size: 12.5px;
					color: #334155;
					text-align: center;
					font-weight: 500;
					white-space: nowrap;
					overflow: hidden;
					text-overflow: ellipsis;
				}
				.status-text.success {
					color: #059669;
					font-weight: 600;
				}
				.status-text.error {
					color: #e11d48;
					font-weight: 600;
				}

				/* MyHUJI Calendar Section */
				.calendar-section {
					margin-top: 2px;
				}
				.calendar-section-title {
					font-size: 12px;
					font-weight: 700;
					color: #475569;
					margin-bottom: 10px;
					display: flex;
					align-items: center;
					justify-content: space-between;
				}
				.calendar-range-select {
					width: 100%;
					padding: 9px 10px;
					margin-bottom: 10px;
					border-radius: 10px;
					border: 1px solid #cbd5e1;
					background: #f8fafc;
					color: #1e293b;
					font-family: inherit;
					font-size: 12.5px;
					font-weight: 500;
					cursor: pointer;
				}
				.calendar-range-select:focus {
					outline: none;
					border-color: #0d9488;
				}
				.calendar-custom-dates {
					display: none;
					gap: 8px;
					margin-bottom: 10px;
				}
				.calendar-custom-dates.visible {
					display: flex;
				}
				.calendar-date-field {
					flex: 1;
					display: flex;
					flex-direction: column;
					gap: 3px;
					font-size: 11px;
					font-weight: 600;
					color: #475569;
				}
				.calendar-date-wrapper {
					position: relative;
					display: flex;
					align-items: center;
					justify-content: space-between;
					padding: 7px 9px;
					border-radius: 8px;
					border: 1px solid #cbd5e1;
					background: #ffffff;
					color: #0f172a;
					font-size: 12.5px;
					font-weight: 500;
					cursor: pointer;
					transition: border-color 0.2s ease;
				}
				.calendar-date-wrapper:hover,
				.calendar-date-wrapper:focus-within {
					border-color: #0d9488;
				}
				.calendar-date-display {
					direction: ltr;
					font-variant-numeric: tabular-nums;
				}
				.calendar-date-icon {
					color: #64748b;
					flex-shrink: 0;
				}
				.calendar-date-input {
					position: absolute;
					inset: 0;
					width: 100%;
					height: 100%;
					opacity: 0;
					cursor: pointer;
					margin: 0;
				}
				.calendar-date-input::-webkit-calendar-picker-indicator {
					position: absolute;
					inset: 0;
					width: 100%;
					height: 100%;
					margin: 0;
					padding: 0;
					cursor: pointer;
				}
				.btn-calendar {
					flex: 1;
					background: #f0fdfa;
					color: #0f766e;
					border: 1px solid #99f6e4;
					padding: 10px 10px;
					font-size: 12.5px;
				}
				.btn-calendar:hover:not(:disabled) {
					background: #ccfbf1;
				}
				.btn-exams {
					flex: 1;
					background: #fef2f2;
					color: #b91c1c;
					border: 1px solid #fecaca;
					padding: 10px 10px;
					font-size: 12.5px;
				}
				.btn-exams:hover:not(:disabled) {
					background: #fee2e2;
				}
				.calendar-helper {
					display: block;
					text-align: center;
					margin-top: 4px;
					font-size: 11.5px;
					color: #64748b;
					text-decoration: none;
				}
				.calendar-helper:hover {
					color: #4f46e5;
					text-decoration: underline;
				}
			</style>

			<div class="widget-card" id="huji-downloader-widget">
				<div class="header">
					<div class="brand">
						<img src="${chrome.runtime.getURL("icon.png")}" alt="Logo" class="brand-logo">
						<div class="brand-titles">
							<h3 class="brand-title">כלי עזר • רפואה עברית</h3>
							<span class="brand-subtitle">כלי מחזור 2033 • v${currentVersion}</span>
						</div>
					</div>
					<button id="huji-close-btn" class="close-btn" title="סגור חלון" aria-label="סגור חלון">
						<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
							<line x1="18" y1="6" x2="6" y2="18"></line>
							<line x1="6" y1="6" x2="18" y2="18"></line>
						</svg>
					</button>
				</div>

				<div id="huji-update-banner" class="update-banner">
					<div class="update-banner-info">
						<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0; color: #0d9488;">
							<circle cx="12" cy="12" r="10"></circle>
							<polyline points="16 12 12 8 8 12"></polyline>
							<line x1="12" y1="16" x2="12" y2="8"></line>
						</svg>
						<span id="huji-update-version-text">זמינה גרסה חדשה!</span>
					</div>
					<a id="huji-update-link" href="#" target="_blank" rel="noopener noreferrer" class="update-link">לעדכון בפורטל</a>
				</div>

				<div id="huji-inline-notice" class="inline-notice"></div>

				<div class="tabs-bar" role="tablist">
					<button id="huji-tab-moodle" class="tab-btn active" role="tab" aria-selected="true">
						<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
							<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
							<polyline points="7 10 12 15 17 10"></polyline>
							<line x1="12" y1="15" x2="12" y2="3"></line>
						</svg>
						<span>הורדת קורס</span>
					</button>
					<button id="huji-tab-calendar" class="tab-btn" role="tab" aria-selected="false">
						<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
							<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
							<line x1="16" y1="2" x2="16" y2="6"></line>
							<line x1="8" y1="2" x2="8" y2="6"></line>
							<line x1="3" y1="10" x2="21" y2="10"></line>
						</svg>
						<span>יומן ומבחנים</span>
					</button>
				</div>

				<div id="huji-panel-moodle">
					<div id="huji-main-view">
						<div class="btn-row">
							<button id="huji-start-btn" class="btn btn-primary">
								<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
									<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
									<polyline points="7 10 12 15 17 10"></polyline>
									<line x1="12" y1="15" x2="12" y2="3"></line>
								</svg>
								<span>הורד הכול</span>
							</button>
							<button id="huji-select-btn" class="btn btn-secondary">
								<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
									<polyline points="9 11 12 14 22 4"></polyline>
									<path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>
								</svg>
								<span>בחירה סלקטיבית</span>
							</button>
						</div>
						<button id="huji-stop-btn" disabled class="btn btn-stop">
							<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
								<rect x="6" y="6" width="12" height="12" rx="2"></rect>
							</svg>
							<span>עצור תהליך</span>
						</button>
					</div>

					<div id="huji-selection-view">
						<div class="selection-title">בחרו את הפריטים שתרצו להוריד:</div>
						<div id="huji-recordings-list" class="selection-list"></div>
						<div class="btn-row">
							<button id="huji-download-selected-btn" class="btn btn-success">
								<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
									<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
									<polyline points="7 10 12 15 17 10"></polyline>
									<line x1="12" y1="15" x2="12" y2="3"></line>
								</svg>
								<span id="huji-download-selected-text">הורד נבחרים</span>
							</button>
							<button id="huji-cancel-select-btn" class="btn btn-neutral">חזרה</button>
						</div>
					</div>

					<div class="progress-wrapper">
						<div class="progress-header">
							<span id="huji-phase-label" class="phase-label">מוכן להורדה</span>
							<span id="huji-percent-label" class="percent-label">0%</span>
						</div>
						<div class="progress-track">
							<div id="huji-progress-fill" class="progress-fill"></div>
						</div>
						<div id="huji-status-text" class="status-text">ממתין להתחלת התהליך...</div>
					</div>
				</div>

				<div id="huji-panel-calendar" style="display: none;">
					<div class="calendar-section">
						<div class="calendar-section-title">
							<span>ייצוא מ-MyHUJI ליומן</span>
							<span dir="ltr" style="font-weight: 600; color: #94a3b8;">.ics</span>
						</div>
						<select id="huji-cal-range-select" class="calendar-range-select" aria-label="טווח תאריכים למערכת השעות">
							<option value="year" selected>טווח מערכת: כל השנה (10 חודשים קדימה)</option>
							<option value="3months">טווח מערכת: 3 חודשים קדימה (90 יום)</option>
							<option value="month">טווח מערכת: חודש קדימה (30 יום)</option>
							<option value="week">טווח מערכת: 7 ימים קדימה</option>
							<option value="custom">טווח מערכת: בחירה מותאמת אישית</option>
						</select>
						<div id="huji-cal-custom-dates" class="calendar-custom-dates">
							<label class="calendar-date-field">
								<span>מתאריך</span>
								<div class="calendar-date-wrapper">
									<span id="huji-cal-start-display" class="calendar-date-display">--/--/----</span>
									<svg class="calendar-date-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
										<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
										<line x1="16" y1="2" x2="16" y2="6"></line>
										<line x1="8" y1="2" x2="8" y2="6"></line>
										<line x1="3" y1="10" x2="21" y2="10"></line>
									</svg>
									<input type="date" id="huji-cal-start-date" class="calendar-date-input">
								</div>
							</label>
							<label class="calendar-date-field">
								<span>עד תאריך</span>
								<div class="calendar-date-wrapper">
									<span id="huji-cal-end-display" class="calendar-date-display">--/--/----</span>
									<svg class="calendar-date-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
										<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
										<line x1="16" y1="2" x2="16" y2="6"></line>
										<line x1="8" y1="2" x2="8" y2="6"></line>
										<line x1="3" y1="10" x2="21" y2="10"></line>
									</svg>
									<input type="date" id="huji-cal-end-date" class="calendar-date-input">
								</div>
							</label>
						</div>
						<div class="btn-row">
							<button id="huji-export-timetable-btn" class="btn btn-calendar">
								<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
									<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
									<line x1="16" y1="2" x2="16" y2="6"></line>
									<line x1="8" y1="2" x2="8" y2="6"></line>
									<line x1="3" y1="10" x2="21" y2="10"></line>
								</svg>
								<span id="huji-export-timetable-text">ייצוא מערכת</span>
							</button>
							<button id="huji-export-exams-btn" class="btn btn-exams">
								<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
									<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
									<polyline points="14 2 14 8 20 8"></polyline>
									<line x1="16" y1="13" x2="8" y2="13"></line>
									<line x1="16" y1="17" x2="8" y2="17"></line>
								</svg>
								<span id="huji-export-exams-text">ייצוא מבחנים</span>
							</button>
						</div>
						<a
							href="https://calendar.google.com/calendar/u/0/r/settings/export"
							target="_blank"
							rel="noopener noreferrer"
							class="calendar-helper"
						>לייבוא מהיר ל-Google Calendar ↗</a>
					</div>
				</div>
			</div>
		`;

		document.body.appendChild(host);

		// Trigger silent update check against GitHub manifest.json
		checkAndRenderUpdateBanner();

		// Close widget
		getEl("huji-close-btn").addEventListener("click", () => {
			host.style.display = "none";
		});

		// Switch between Moodle Downloader tab and MyHUJI Calendar tab
		const tabMoodleBtn = getEl("huji-tab-moodle");
		const tabCalendarBtn = getEl("huji-tab-calendar");
		const panelMoodle = getEl("huji-panel-moodle");
		const panelCalendar = getEl("huji-panel-calendar");

		function switchTab(activeTab) {
			const isMoodle = activeTab === "moodle";
			tabMoodleBtn.classList.toggle("active", isMoodle);
			tabMoodleBtn.setAttribute("aria-selected", String(isMoodle));
			tabCalendarBtn.classList.toggle("active", !isMoodle);
			tabCalendarBtn.setAttribute("aria-selected", String(!isMoodle));

			panelMoodle.style.display = isMoodle ? "block" : "none";
			panelCalendar.style.display = isMoodle ? "none" : "block";
		}

		tabMoodleBtn.addEventListener("click", () => switchTab("moodle"));
		tabCalendarBtn.addEventListener("click", () => switchTab("calendar"));

		// Download All
		getEl("huji-start-btn").addEventListener("click", () => {
			if (!window.HujiMoodleDownloader) {
				showInlineNotice(
					"יש לרענן את העמוד כדי להפעיל את ההורדה.",
					"warning"
				);
				return;
			}
			if (window.HujiMoodleDownloader.isRunning()) return;
			window.HujiMoodleDownloader.start(null, getMoodleUiCallbacks());
		});

		// Open Custom Selection View
		getEl("huji-select-btn").addEventListener("click", () => {
			if (window.HujiMoodleDownloader?.isRunning()) return;

			const panoptoNodes = document.querySelectorAll(
				'.block_panopto a[href*="Viewer.aspx"], .panopto-completed-container a'
			);
			const sectionNodes = document.querySelectorAll("h3.sectionname a");

			if (panoptoNodes.length === 0 && sectionNodes.length === 0) {
				showInlineNotice(
					"לא נמצאו קבצים או הקלטות להורדה בעמוד זה. ודאו שאתם בעמוד הראשי של הקורס.",
					"warning"
				);
				return;
			}

			const listContainer = getEl("huji-recordings-list");
			listContainer.innerHTML = "";

			// --- Panopto Recordings Section ---
			if (panoptoNodes.length > 0) {
				const panoptoHeader = document.createElement("div");
				panoptoHeader.className = "group-header panopto";
				panoptoHeader.innerHTML = `
					<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
						<polygon points="23 7 16 12 23 17 23 7"></polygon>
						<rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect>
					</svg>
					<span>הקלטות Panopto (${panoptoNodes.length})</span>
				`;
				listContainer.appendChild(panoptoHeader);

				const selectAllPanoptoLabel = document.createElement("label");
				selectAllPanoptoLabel.className = "select-all-row";

				const selectAllPanoptoCb = document.createElement("input");
				selectAllPanoptoCb.type = "checkbox";
				selectAllPanoptoCb.addEventListener("change", (e) => {
					widgetShadow
						.querySelectorAll(".huji-panopto-checkbox")
						.forEach((cb) => (cb.checked = e.target.checked));
					updateSelectedCounter();
				});
				selectAllPanoptoLabel.appendChild(selectAllPanoptoCb);
				selectAllPanoptoLabel.appendChild(
					document.createTextNode("בחר / נקה את כל ההקלטות")
				);
				listContainer.appendChild(selectAllPanoptoLabel);

				for (let i = 0; i < panoptoNodes.length; i++) {
					const a = panoptoNodes[i];
					let rawText =
						a.innerText ||
						a.textContent ||
						a.getAttribute("title") ||
						a.getAttribute("alt") ||
						"";
					let cleanTitle =
						rawText
							.replace(/[\r\n]+/g, " ")
							.trim()
							.replace(/[\/\\?%*:|"<>]/g, "-")
							.replace(/\.+$/, "")
							.trim() || "Recording";
					const recordingNumber = panoptoNodes.length - i;

					const label = document.createElement("label");
					label.className = "item-row";

					const cb = document.createElement("input");
					cb.type = "checkbox";
					cb.value = i;
					cb.className = "huji-panopto-checkbox";
					cb.addEventListener("change", updateSelectedCounter);

					const textSpan = document.createElement("span");
					textSpan.textContent = `(${recordingNumber}) ${cleanTitle}`;

					label.appendChild(cb);
					label.appendChild(textSpan);
					listContainer.appendChild(label);
				}
			}

			// --- Course Sections Section ---
			if (sectionNodes.length > 0) {
				const sectionHeader = document.createElement("div");
				sectionHeader.className = "group-header sections";
				sectionHeader.innerHTML = `
					<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
						<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
					</svg>
					<span>יחידות הקורס (${sectionNodes.length})</span>
				`;
				listContainer.appendChild(sectionHeader);

				const selectAllSectionsLabel = document.createElement("label");
				selectAllSectionsLabel.className = "select-all-row";

				const selectAllSectionsCb = document.createElement("input");
				selectAllSectionsCb.type = "checkbox";
				selectAllSectionsCb.addEventListener("change", (e) => {
					widgetShadow
						.querySelectorAll(".huji-section-checkbox")
						.forEach((cb) => (cb.checked = e.target.checked));
					updateSelectedCounter();
				});
				selectAllSectionsLabel.appendChild(selectAllSectionsCb);
				selectAllSectionsLabel.appendChild(
					document.createTextNode("בחר / נקה את כל היחידות")
				);
				listContainer.appendChild(selectAllSectionsLabel);

				for (let i = 0; i < sectionNodes.length; i++) {
					const node = sectionNodes[i];
					let cleanTitle =
						node.innerText
							.replace(/[\r\n]+/g, " ")
							.trim()
							.replace(/[\/\\?%*:|"<>]/g, "-")
							.replace(/\.+$/, "")
							.trim() || `Section_${i + 1}`;

					const label = document.createElement("label");
					label.className = "item-row";

					const cb = document.createElement("input");
					cb.type = "checkbox";
					cb.value = i;
					cb.className = "huji-section-checkbox";
					cb.addEventListener("change", updateSelectedCounter);

					const textSpan = document.createElement("span");
					textSpan.textContent = `(${i + 1}) ${cleanTitle}`;

					label.appendChild(cb);
					label.appendChild(textSpan);
					listContainer.appendChild(label);
				}
			}

			updateSelectedCounter();
			getEl("huji-main-view").style.display = "none";
			getEl("huji-selection-view").style.display = "block";
		});

		// Back from Selection View
		getEl("huji-cancel-select-btn").addEventListener("click", () => {
			getEl("huji-selection-view").style.display = "none";
			getEl("huji-main-view").style.display = "block";
		});

		// Download Selected Items
		getEl("huji-download-selected-btn").addEventListener("click", () => {
			const panoptoCheckboxes = widgetShadow.querySelectorAll(
				".huji-panopto-checkbox:checked"
			);
			const sectionCheckboxes = widgetShadow.querySelectorAll(
				".huji-section-checkbox:checked"
			);

			if (
				panoptoCheckboxes.length === 0 &&
				sectionCheckboxes.length === 0
			) {
				showInlineNotice(
					"יש לבחור לפחות פריט אחד לפני תחילת ההורדה.",
					"warning"
				);
				return;
			}

			const panoptoNodes = document.querySelectorAll(
				'.block_panopto a[href*="Viewer.aspx"], .panopto-completed-container a'
			);
			const sectionNodes = document.querySelectorAll("h3.sectionname a");

			const selectedData = {
				panopto: [],
				sections: [],
			};

			panoptoCheckboxes.forEach((cb) => {
				const idx = parseInt(cb.value);
				selectedData.panopto.push({
					element: panoptoNodes[idx],
					index: idx,
					total: panoptoNodes.length,
				});
			});

			sectionCheckboxes.forEach((cb) => {
				const idx = parseInt(cb.value);
				selectedData.sections.push({
					title: sectionNodes[idx].innerText.trim(),
					url: sectionNodes[idx].href,
					originalIndex: idx, // Preserves the original chronological numbering
				});
			});

			if (!window.HujiMoodleDownloader) {
				showInlineNotice(
					"יש לרענן את העמוד כדי להפעיל את ההורדה.",
					"warning"
				);
				return;
			}

			getEl("huji-selection-view").style.display = "none";
			getEl("huji-main-view").style.display = "block";

			window.HujiMoodleDownloader.start(
				selectedData,
				getMoodleUiCallbacks()
			);
		});

		// Stop Process
		getEl("huji-stop-btn").addEventListener("click", () => {
			window.HujiMoodleDownloader?.abort();
			const statusEl = getEl("huji-status-text");
			if (statusEl) {
				statusEl.className = "status-text error";
				statusEl.textContent = "עוצר את התהליך...";
			}
		});

		// Toggle custom date range inputs for timetable export
		const rangeSelect = getEl("huji-cal-range-select");
		const customDatesBox = getEl("huji-cal-custom-dates");
		const startDateInput = getEl("huji-cal-start-date");
		const endDateInput = getEl("huji-cal-end-date");
		const startDateDisplay = getEl("huji-cal-start-display");
		const endDateDisplay = getEl("huji-cal-end-display");

		// Format a local Date object to YYYY-MM-DD for native <input type="date">
		function toLocalIsoDate(dateObj) {
			const y = dateObj.getFullYear();
			const m = String(dateObj.getMonth() + 1).padStart(2, "0");
			const d = String(dateObj.getDate()).padStart(2, "0");
			return `${y}-${m}-${d}`;
		}

		// Sync visible DD/MM/YYYY label with the underlying YYYY-MM-DD input value
		function syncDateDisplay(inputEl, displayEl) {
			if (!inputEl.value) {
				displayEl.textContent = "--/--/----";
				return;
			}
			const [y, m, d] = inputEl.value.split("-");
			displayEl.textContent = y && m && d ? `${d}/${m}/${y}` : "--/--/----";
		}

		startDateInput.addEventListener("change", () =>
			syncDateDisplay(startDateInput, startDateDisplay)
		);
		endDateInput.addEventListener("change", () =>
			syncDateDisplay(endDateInput, endDateDisplay)
		);

		rangeSelect.addEventListener("change", () => {
			const isCustom = rangeSelect.value === "custom";
			customDatesBox.classList.toggle("visible", isCustom);
			if (isCustom && !startDateInput.value && !endDateInput.value) {
				const now = new Date();
				const nextMonth = new Date(
					now.getFullYear(),
					now.getMonth() + 1,
					now.getDate()
				);
				startDateInput.value = toLocalIsoDate(now);
				endDateInput.value = toLocalIsoDate(nextMonth);
				syncDateDisplay(startDateInput, startDateDisplay);
				syncDateDisplay(endDateInput, endDateDisplay);
			}
		});

		// Helper to trigger MyHUJI calendar/exams export with button locking
		function runMyHujiExport(mode) {
			const ttBtn = getEl("huji-export-timetable-btn");
			const ttText = getEl("huji-export-timetable-text");
			const exBtn = getEl("huji-export-exams-btn");
			const exText = getEl("huji-export-exams-text");

			const options = { mode };
			if (mode === "timetable") {
				options.range = rangeSelect.value;
				if (options.range === "custom") {
					if (!startDateInput.value || !endDateInput.value) {
						showInlineNotice(
							"יש לבחור תאריך התחלה ותאריך סיום.",
							"warning"
						);
						return;
					}
					if (startDateInput.value > endDateInput.value) {
						showInlineNotice(
							"תאריך ההתחלה חייב להיות לפני תאריך הסיום.",
							"warning"
						);
						return;
					}
					options.startDate = startDateInput.value;
					options.endDate = endDateInput.value;
				}
			}

			ttBtn.disabled = true;
			exBtn.disabled = true;
			if (mode === "timetable") {
				ttText.textContent = "מייצא מערכת...";
			} else {
				exText.textContent = "מייצא מבחנים...";
			}

			chrome.runtime.sendMessage(
				{ action: "exportMyHujiCalendar", options },
				(res) => {
					ttBtn.disabled = false;
					exBtn.disabled = false;
					ttText.textContent = "ייצוא מערכת";
					exText.textContent = "ייצוא מבחנים";

					if (chrome.runtime.lastError) {
						showInlineNotice(
							"שגיאת תקשורת עם התוסף. נסו לרענן את העמוד.",
							"warning"
						);
						return;
					}
					if (res && res.success) {
						const label =
							res.mode === "exams" ? "מבחנים" : "שיעורים";
						showInlineNotice(
							`קובץ היומן ירד בהצלחה! (${res.count} ${label})`,
							"info"
						);
					} else {
						showInlineNotice(
							`שגיאה בייצוא היומן: ${
								res?.error || "שגיאה לא ידועה"
							}`,
							"warning"
						);
					}
				}
			);
		}

		// Export MyHUJI Timetable (.ics)
		getEl("huji-export-timetable-btn").addEventListener("click", () => {
			runMyHujiExport("timetable");
		});

		// Export MyHUJI Exams (.ics)
		getEl("huji-export-exams-btn").addEventListener("click", () => {
			runMyHujiExport("exams");
		});
	}
})();