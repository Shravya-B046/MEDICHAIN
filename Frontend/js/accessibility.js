/**
 * MEDICHAIN Unified Accessibility Package (Frontend/js/accessibility.js)
 * Activates automatically across ALL tabs when medichain_mode === "accessible".
 * Provides:
 *  - High-Contrast Dark UI & Font Scaling (100% / 120% / 140%)
 *  - Indian-English (en-IN) Auto-Speak & Page Summary Reader
 *  - Spacebar Universal Voice Router (switch tabs by name, dictate questions, trigger page actions)
 *  - Spoken Keyboard Focus & Escape Quick-Menu / Stop Speech
 *  - Screen-Reader ARIA Live Regions & Decorative Icon Hiding
 */
(function (global) {
    "use strict";

    var audioCtx = null;
    var activeVoiceRec = null;
    var isVoiceCapturing = false;
    var isSpeakingSequence = false;
    var speechKeepAliveTimer = null;
    var activeSpeechToken = 0;
    var lastSpokenTimeout = null;
    var lastStatusBubble = null;

    function getMode() {
        return localStorage.getItem("medichain_mode") || "standard";
    }

    function isAccessibleMode() {
        return getMode() === "accessible";
    }

    function isAutoSpeakEnabled() {
        var val = localStorage.getItem("medichain_autospeak");
        if (val === null) return isAccessibleMode();
        return val === "true";
    }

    function getFontScale() {
        var s = parseInt(localStorage.getItem("medichain_a11y_font") || "100", 10);
        return [100, 120, 140].indexOf(s) !== -1 ? s : 100;
    }

    function isHighContrast() {
        var hc = localStorage.getItem("medichain_a11y_contrast");
        if (hc === null) return isAccessibleMode();
        return hc === "true";
    }

    function getSpeechRate() {
        var r = parseFloat(localStorage.getItem("medichain_a11y_rate") || "0.83");
        return [0.72, 0.83, 0.95].indexOf(r) !== -1 ? r : 0.83;
    }

    function getSpeechRateLabel(r) {
        if (r <= 0.74) return "Extra Slow";
        if (r <= 0.86) return "Calm";
        return "Normal";
    }

    // -------------------------------------------------------------------------
    // 1. WEB AUDIO CHIMES (Non-Visual Tactile Feedback)
    // -------------------------------------------------------------------------
    function playTone(kind) {
        try {
            var AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            if (!audioCtx) audioCtx = new AudioCtx();
            if (audioCtx.state === "suspended") audioCtx.resume();

            var osc = audioCtx.createOscillator();
            var gain = audioCtx.createGain();
            var now = audioCtx.currentTime;
            osc.type = "sine";

            if (kind === "error") {
                osc.frequency.setValueAtTime(310, now);
                osc.frequency.linearRampToValueAtTime(210, now + 0.18);
            } else if (kind === "success") {
                osc.frequency.setValueAtTime(523.25, now);
                osc.frequency.exponentialRampToValueAtTime(880, now + 0.16);
            } else if (kind === "nav") {
                osc.frequency.setValueAtTime(440, now);
                osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.12);
            } else {
                osc.frequency.setValueAtTime(587.33, now);
                osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.12);
            }

            gain.gain.setValueAtTime(0.16, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
            osc.connect(gain);
            gain.connect(audioCtx.destination);
            osc.start();
            osc.stop(now + 0.25);
        } catch (e) { }
    }

    // -------------------------------------------------------------------------
    // 2. INDIAN ENGLISH VOICE ENGINE (Warm Voice + Zero Cutoff Chunking)
    // -------------------------------------------------------------------------
    function getIndianVoice(targetLang) {
        if (!("speechSynthesis" in window)) return null;
        var voices = window.speechSynthesis.getVoices() || [];
        if (!voices.length) return null;

        var langLower = (targetLang || "en-IN").toLowerCase();
        var prefix = langLower.split("-")[0];

        // Non-English regional match (Kannada, Hindi, Marathi)
        if (prefix !== "en") {
            var exactRegional = voices.find(function (v) { return v.lang && v.lang.toLowerCase() === langLower; });
            if (exactRegional) return exactRegional;
            var prefixRegional = voices.find(function (v) { return v.lang && v.lang.toLowerCase().startsWith(prefix); });
            if (prefixRegional) return prefixRegional;
        }

        // Prioritize warm, natural Indian English voices first
        var preferredOrder = [
            "neerja",
            "prabhat",
            "google english (india)",
            "google india",
            "heera",
            "ravi",
            "veena",
            "rishi"
        ];
        for (var i = 0; i < preferredOrder.length; i++) {
            var key = preferredOrder[i];
            var found = voices.find(function (v) { return (v.name || "").toLowerCase().indexOf(key) !== -1; });
            if (found) return found;
        }

        var exactIn = voices.find(function (v) {
            var vl = (v.lang || "").toLowerCase();
            return vl === "en-in" || vl === "en_in";
        });
        if (exactIn) return exactIn;

        var gbVoice = voices.find(function (v) { return v.lang && v.lang.toLowerCase() === "en-gb"; });
        if (gbVoice) return gbVoice;

        return voices.find(function (v) { return v.lang && v.lang.toLowerCase().startsWith("en"); }) || voices[0] || null;
    }

    function whenVoicesReady(callback) {
        if (!("speechSynthesis" in window)) {
            callback();
            return;
        }
        var voices = window.speechSynthesis.getVoices() || [];
        if (voices.length) {
            callback();
            return;
        }
        var called = false;
        var done = function () {
            if (called) return;
            called = true;
            callback();
        };
        window.speechSynthesis.onvoiceschanged = function () {
            try { window.speechSynthesis.getVoices(); } catch (e) { }
            done();
        };
        setTimeout(done, 900);
    }

    if ("speechSynthesis" in window) {
        window.speechSynthesis.onvoiceschanged = function () {
            try { window.speechSynthesis.getVoices(); } catch (e) { }
        };
        try { window.speechSynthesis.getVoices(); } catch (e) { }
    }

    function cleanSpeechText(raw) {
        if (!raw) return "";
        return String(raw)
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
            .replace(/[*_`#>]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    }

    function splitIntoSpeechChunks(text) {
        // Split into natural sentences <= 180 chars so Chrome never drops/cuts off long responses
        var sentences = text.match(/[^.!?]+[.!?]*/g) || [text];
        var chunks = [];
        var current = "";
        for (var i = 0; i < sentences.length; i++) {
            var s = sentences[i].trim();
            if (!s) continue;
            if ((current + " " + s).trim().length <= 180) {
                current = (current + " " + s).trim();
            } else {
                if (current) chunks.push(current);
                if (s.length <= 180) {
                    current = s;
                } else {
                    var words = s.split(/\s+/);
                    current = "";
                    for (var w = 0; w < words.length; w++) {
                        if ((current + " " + words[w]).trim().length <= 170) {
                            current = (current + " " + words[w]).trim();
                        } else {
                            if (current) chunks.push(current);
                            current = words[w];
                        }
                    }
                }
            }
        }
        if (current) chunks.push(current);
        return chunks.length ? chunks : [text];
    }

    function clearSpeechKeepAlive() {
        if (speechKeepAliveTimer) {
            clearInterval(speechKeepAliveTimer);
            speechKeepAliveTimer = null;
        }
    }

    function stopAllSpeech() {
        activeSpeechToken++;
        isSpeakingSequence = false;
        clearSpeechKeepAlive();
        if (typeof global.stopSpeaking === "function") {
            try { global.stopSpeaking(); } catch (e) { }
        }
        if ("speechSynthesis" in window) {
            try { window.speechSynthesis.cancel(); } catch (e) { }
        }
    }

    function speakText(text, options) {
        options = options || {};
        var clean = cleanSpeechText(text);
        if (!clean) {
            if (options.onDone) options.onDone();
            return;
        }

        showA11yStatus("🔊 " + (clean.length > 110 ? clean.substring(0, 110) + "..." : clean));

        if (!("speechSynthesis" in window)) {
            if (options.onDone) options.onDone();
            return;
        }

        try {
            activeSpeechToken++;
            var myToken = activeSpeechToken;
            clearSpeechKeepAlive();
            window.speechSynthesis.cancel();
            if (window.speechSynthesis.paused) {
                window.speechSynthesis.resume();
            }

            whenVoicesReady(function () {
                if (myToken !== activeSpeechToken) return;

                var chunks = splitIntoSpeechChunks(clean);
                var lang = options.lang || getActiveSpeechLang();
                var voice = getIndianVoice(lang);
                var rate = (typeof options.rate === "number") ? options.rate : getSpeechRate();
                var finished = false;

                var finishCallback = function () {
                    if (finished) return;
                    finished = true;
                    isSpeakingSequence = false;
                    clearSpeechKeepAlive();
                    if (options.onDone && myToken === activeSpeechToken) {
                        options.onDone();
                    }
                };

                isSpeakingSequence = true;
                // Chrome desktop keepalive prevents silent 15s cutoff on longer utterances
                speechKeepAliveTimer = setInterval(function () {
                    if (!isSpeakingSequence || myToken !== activeSpeechToken) {
                        clearSpeechKeepAlive();
                        return;
                    }
                    if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
                        window.speechSynthesis.pause();
                        window.speechSynthesis.resume();
                    }
                }, 8000);

                function speakChunkAt(idx) {
                    if (myToken !== activeSpeechToken) return;
                    if (idx >= chunks.length) {
                        finishCallback();
                        return;
                    }
                    var u = new SpeechSynthesisUtterance(chunks[idx]);
                    if (voice) {
                        u.voice = voice;
                        u.lang = voice.lang;
                    } else {
                        u.lang = lang || "en-IN";
                    }
                    u.rate = rate;
                    u.pitch = 1.0;
                    u.volume = 1.0;

                    u.onend = function () {
                        if (myToken !== activeSpeechToken) return;
                        speakChunkAt(idx + 1);
                    };
                    u.onerror = function (err) {
                        if (err && (err.error === "canceled" || err.error === "interrupted")) {
                            clearSpeechKeepAlive();
                            return;
                        }
                        if (myToken !== activeSpeechToken) return;
                        speakChunkAt(idx + 1);
                    };

                    global._a11yActiveUtterance = u;
                    window.speechSynthesis.speak(u);
                }

                speakChunkAt(0);

                // Safety fallback if browser speech synthesis hangs silently
                if (options.onDone) {
                    setTimeout(finishCallback, Math.max(5500, clean.length * 115));
                }
            });
        } catch (e) {
            isSpeakingSequence = false;
            clearSpeechKeepAlive();
            if (options.onDone) options.onDone();
        }
    }

    function getActiveSpeechLang() {
        var langCode = localStorage.getItem("medichain_lang") || "en";
        var map = { en: "en-IN", kn: "kn-IN", hi: "hi-IN", mr: "mr-IN" };
        return map[langCode] || "en-IN";
    }

    // -------------------------------------------------------------------------
    // 3. PAGE DETECTION & DYNAMIC SCREEN READER SUMMARY
    // -------------------------------------------------------------------------
    function getCurrentPageKey() {
        var path = (window.location.pathname || "").toLowerCase();
        if (path.indexOf("assistant") !== -1) return "assistant";
        if (path.indexOf("resources") !== -1) return "resources";
        if (path.indexOf("emergency") !== -1) return "emergency";
        if (path.indexOf("reports") !== -1) return "reports";
        if (path.indexOf("admin") !== -1) return "admin";
        return "dashboard";
    }

    function getCurrentTabLabel(pageKey) {
        var tabNames = {
            dashboard: "Dashboard",
            assistant: "AI Health Assistant",
            resources: "Hospital Resources",
            emergency: "Emergency Coordination",
            reports: "Report Analysis",
            admin: "Admin Panel"
        };
        return tabNames[pageKey || getCurrentPageKey()] || "MEDICHAIN";
    }

    function getTabContentsDescription(pageKey) {
        var key = pageKey || getCurrentPageKey();
        var descriptions = {
            dashboard: "At the top is Platform Overview with Hospitals Connected, Available Beds, and Active Emergencies. Below are 4 feature cards to click: Explore Assistant, View Resources, Manage Emergency, and Analyze Report. Left menu has all tabs and Logout is at top right. Press Spacebar anytime to speak — say What is on this screen, Click followed by any button name, or say any tab name.",
            assistant: "At the top are Language selector, Upload Image or File, and Clear Chat. In the middle are chat replies with Speak Out Loud buttons. At the bottom chat bar, the plus button on the left attaches images or reports, middle box is for typing, mic button is on the right, and Send is at far right. Press Spacebar anytime to ask a health question, say Click Clear Chat, or say What is on this screen.",
            resources: "At the top are 6 cards showing Total Beds, Available Beds, Occupied Beds, ICU Beds, Doctors On Duty, and Ambulances. Below are a search box, category filter, Refresh Data button, and the resource details table. Press Spacebar anytime and say What is on this screen, Click Refresh Data, or Read summary.",
            emergency: "At the top are 4 emergency overview cards. In the middle is the emergency request form with Emergency Type, Triage Priority, Incident Location with Use Current Location button, Destination Hospital, and red Submit Emergency Request button. Below are case filter tabs with Dispatch and Resolve buttons. Press Spacebar anytime and say What is on this screen, Click Use Current Location, or say any tab name.",
            reports: "This screen has three sections from top to bottom. Top section, Upload Medical Report: has Choose File to open File Explorer and upload a PDF, JPG, or PNG report, and the blue Analyze Report button directly below it. Middle section, Preliminary Analysis: shows your scanned report summary. Bottom section, Multi-Report Comparison: has Load Sample Reports at top right, Report 1 and Report 2 upload slots, Add Report button, and Compare Reports button. Press Spacebar anytime to talk — say What is on this screen, Click Choose File, Click Analyze Report, Click Load Sample Reports, or say any tab name.",
            admin: "At the top are 4 Platform Overview cards, followed by 3 shortcut cards to Manage Hospitals, View Emergencies, and View Reports. Below is the Register a New Hospital form with Add Hospital button and the Registered Hospitals table. Press Spacebar anytime and say What is on this screen, Click Manage Hospitals, or say any tab name."
        };
        return descriptions[key] || "Press Spacebar anytime to speak a voice command, ask what is on this screen, or open another tab.";
    }

    function getElementAccessibleName(el) {
        if (!el) return "";
        var text = el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("title") || el.getAttribute("placeholder") || "";
        return cleanSpeechText(text);
    }

    function getVisibleClickableItems() {
        var nodes = document.querySelectorAll("main button, main a, main input[type='file'], main input[type='submit']");
        var seen = {};
        var items = [];
        nodes.forEach(function (el) {
            if (el.closest("#medichainA11yBar") || el.classList.contains("a11y-skip-link") || el.disabled) return;
            var style = window.getComputedStyle(el);
            if (!style || style.display === "none" || style.visibility === "hidden") return;
            if (el.offsetParent === null && style.position !== "fixed") return;
            var label = "";
            if (el.tagName === "INPUT" && el.type === "file") {
                label = el.id === "reportFile" ? "Choose File" : (getElementAccessibleName(el) || "Choose File");
            } else {
                label = cleanSpeechText(el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("title") || "");
            }
            if (!label) return;
            var shortLabel = label.split(".")[0].trim();
            if (shortLabel.length > 55) shortLabel = shortLabel.substring(0, 55).trim();
            var key = shortLabel.toLowerCase();
            if (!seen[key]) {
                seen[key] = true;
                items.push({ el: el, label: shortLabel, search: (label + " " + (el.getAttribute("aria-label") || "") + " " + (el.id || "")).toLowerCase() });
            }
        });
        return items;
    }

    function buildLiveScreenGuide() {
        var key = getCurrentPageKey();
        var tabLabel = getCurrentTabLabel(key);
        var desc = getTabContentsDescription(key);
        var clickables = getVisibleClickableItems().slice(0, 12).map(function (it) { return it.label; });
        var btnListText = clickables.length
            ? (" Clickable buttons on screen right now include: " + clickables.join(", ") + ".")
            : "";
        return "You are on the " + tabLabel + " screen. " + desc + btnListText +
            " Press Spacebar anytime and say Click followed by any button name.";
    }

    function tryClickElementByVoice(rawText) {
        var raw = (rawText || "").trim();
        var lower = raw.toLowerCase().replace(/[.,!?]+$/g, "").trim();
        var clickMatch = lower.match(/^(?:please\s+)?(?:click|press|tap|hit|open|activate|select|run)\s+(?:on\s+|the\s+)?(.+)$/);
        var targetPhrase = clickMatch ? clickMatch[1].trim() : lower;
        targetPhrase = targetPhrase.replace(/\b(button|link|option|tab)\b/g, "").replace(/\s+/g, " ").trim();
        if (!targetPhrase || targetPhrase.length < 2) return false;

        var items = getVisibleClickableItems();
        var tokens = targetPhrase.split(/\s+/).filter(function (t) { return t.length > 1; });
        var best = null;
        var bestScore = 0;

        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var lblLower = it.label.toLowerCase();
            var score = 0;
            if (lblLower === targetPhrase) score += 200;
            else if (lblLower.indexOf(targetPhrase) !== -1) score += 120;
            else if (it.search.indexOf(targetPhrase) !== -1) score += 80;

            for (var t = 0; t < tokens.length; t++) {
                if (lblLower.indexOf(tokens[t]) !== -1) score += 25;
                else if (it.search.indexOf(tokens[t]) !== -1) score += 10;
            }
            if (score > bestScore) {
                bestScore = score;
                best = it;
            }
        }

        if (!best || bestScore < 25) return false;

        playTone("success");
        var el = best.el;
        if (el.tagName === "INPUT" && el.type === "file") {
            if (el.id === "reportFile" && typeof global.openReportsFileExplorer === "function") {
                global.openReportsFileExplorer(true, false);
                return true;
            }
            speakText("Opening File Explorer for " + best.label + ". Press Spacebar once back in MEDICHAIN anytime.");
            setTimeout(function () {
                try { el.click(); } catch (e) { }
            }, 650);
            return true;
        }
        speakText("Clicking " + best.label + ".", { rate: getSpeechRate() });
        setTimeout(function () {
            try { el.click(); } catch (e) { }
        }, 180);
        return true;
    }

    function getCurrentTabMessage() {
        var key = getCurrentPageKey();
        return "You are currently in the " + getCurrentTabLabel(key) + " tab. " + getTabContentsDescription(key);
    }

    function detectCurrentLocationQuestion(text) {
        var lower = (text || "").toLowerCase().replace(/[.,!?]+$/g, "").trim();
        if (!lower) return false;
        return (
            /\bwhere\s+am\s+i(\s+(currently|right\s+now|now))?\b/.test(lower) ||
            /\b(in\s+)?(which|what)\s+(tab|page|section|screen|part)\s+(am\s+i|is\s+this)(\s+(currently|in|on|now|open))?\b/.test(lower) ||
            /\b(what|which)\s+(is\s+)?this\s+(tab|page|section|screen)\b/.test(lower) ||
            /\b(current\s+(tab|page|section|location)|tell\s+me\s+where\s+i\s+am|where\s+i\s+am)\b/.test(lower)
        );
    }

    function getPageGreeting(pageKey) {
        var key = pageKey || getCurrentPageKey();
        var tabLabel = getCurrentTabLabel(key);
        var details = getTabContentsDescription(key);
        var navTab = sessionStorage.getItem("medichain_navigated_tab");
        if (navTab) {
            sessionStorage.removeItem("medichain_navigated_tab");
            sessionStorage.setItem("medichain_welcomed_once", "true");
            return "You are navigated to " + tabLabel + " tab. " + details;
        }

        // Use ONLY pure alphabetic name once on initial login; never say phone numbers or "Hello" on tab navigation
        var rawName = (localStorage.getItem("medichain_patient_name") || "").replace(/[\d\-()+]/g, " ").replace(/\s+/g, " ").trim();
        var welcomedOnce = sessionStorage.getItem("medichain_welcomed_once") === "true";

        if (rawName && !welcomedOnce) {
            sessionStorage.setItem("medichain_welcomed_once", "true");
            return "Hello " + rawName + ", you are in the " + tabLabel + " tab. " + details;
        }
        sessionStorage.setItem("medichain_welcomed_once", "true");
        return "You are navigated to " + tabLabel + " tab. " + details;
    }

    function readCurrentPageSummary() {
        var key = getCurrentPageKey();
        var parts = [];

        if (key === "dashboard") {
            var h = document.getElementById("overviewHospitals");
            var b = document.getElementById("overviewBeds");
            var e = document.getElementById("overviewEmergencies");
            parts.push("Dashboard Summary.");
            if (h) parts.push("Hospitals connected: " + h.textContent.trim() + ".");
            if (b) parts.push("Available beds: " + b.textContent.trim() + ".");
            if (e) parts.push("Active emergencies: " + e.textContent.trim() + ".");
            parts.push("Say Assistant, Hospital Resources, Emergency, or Report Analysis to switch tabs.");
        } else if (key === "resources") {
            var tb = document.getElementById("resTotalBeds");
            var ab = document.getElementById("resAvailableBeds");
            var ob = document.getElementById("resOccupiedBeds");
            var icu = document.getElementById("resIcuBeds");
            parts.push("Hospital Resources Summary.");
            if (tb) parts.push("Total beds: " + tb.textContent.trim() + ".");
            if (ab) parts.push("Available beds: " + ab.textContent.trim() + ".");
            if (ob) parts.push("Occupied beds: " + ob.textContent.trim() + ".");
            if (icu) parts.push("ICU beds: " + icu.textContent.trim() + ".");
            var rows = document.querySelectorAll("table tbody tr");
            if (rows.length) {
                parts.push("Showing " + rows.length + " hospital resource rows.");
            }
        } else if (key === "emergency") {
            var et = document.getElementById("emgTotal");
            var ea = document.getElementById("emgActive");
            var ed = document.getElementById("emgDispatched");
            var er = document.getElementById("emgResolved");
            parts.push("Emergency Coordination Summary.");
            if (et) parts.push("Total emergencies: " + et.textContent.trim() + ".");
            if (ea) parts.push("Active emergencies: " + ea.textContent.trim() + ".");
            if (ed) parts.push("Ambulances dispatched: " + ed.textContent.trim() + ".");
            if (er) parts.push("Resolved cases: " + er.textContent.trim() + ".");
            parts.push("Prototype notice: For real emergencies, dial 112 immediately.");
        } else if (key === "reports") {
            var resBox = document.getElementById("analysisResult");
            if (resBox && resBox.innerText && resBox.innerText.indexOf("will appear here") === -1) {
                parts.push("Report Analysis Result: " + resBox.innerText);
            } else {
                parts.push("No report analyzed yet. Say Upload Report to choose a PDF or image health report.");
            }
        } else if (key === "assistant") {
            var botMsgs = document.querySelectorAll("#chatMessages .bot-message");
            if (botMsgs.length) {
                var lastMsg = botMsgs[botMsgs.length - 1];
                var btn = lastMsg.querySelector(".speak-aloud-btn");
                if (btn && typeof global.toggleSpeech === "function") {
                    global.toggleSpeech(btn);
                    return;
                }
                parts.push(lastMsg.innerText);
            } else {
                parts.push("No assistant messages yet. Press Spacebar to ask a health question.");
            }
        } else if (key === "admin") {
            var tableRows = document.querySelectorAll("#hospitalTableBody tr, table tbody tr");
            parts.push("Admin Panel. Currently showing " + tableRows.length + " hospital entries.");
        }

        speakText(parts.join(" "));
    }

    // -------------------------------------------------------------------------
    // 4. SPACEBAR UNIVERSAL VOICE ROUTER & PROMPT NAVIGATION
    // -------------------------------------------------------------------------
    function detectNavigationTarget(text) {
        var lower = (text || "").toLowerCase().replace(/[.,!?]+$/g, "").trim();
        if (!lower) return null;

        // First check explicit website-task questions (e.g., "how can I upload my report?", "where can I check beds?")
        var websiteTaskRoutes = [
            {
                re: /\b(upload|scan|check|analyze|analyse|submit|see|find|where.*report|how.*report).*\b(report|lab|blood test|medical report)\b|\b(report\s+(section|tab|page))\b/,
                url: "reports.html",
                label: "Report Analysis"
            },
            {
                re: /\b(request|call|send|book|get|need|where.*ambulance|where.*sos|where.*emergency|how.*emergency).*\b(emergency|ambulance|sos)\b|\b(emergency\s+(resources|section|tab|page))\b/,
                url: "emergency.html",
                label: "Emergency Coordination"
            },
            {
                re: /\b(check|see|find|available|how many|where.*bed|where.*icu|where.*hospital).*\b(bed|beds|icu|hospital|hospitals|resources)\b|\b(hospital\s+(resources|section|tab|page))\b/,
                url: "resources.html",
                label: "Hospital Resources"
            },
            {
                re: /\b(ask|talk|chat|speak|scan\s+medicine|medicine\s+info|where.*assistant|how.*assistant).*\b(assistant|ai|medicine|question|symptom)\b|\b(assistant\s+(section|tab|page))\b/,
                url: "assistant.html",
                label: "AI Health Assistant"
            },
            {
                re: /\b(add|manage|edit|delete|create|where.*admin).*\b(hospital|admin|panel|facility)\b|\b(admin\s+(section|tab|page|panel))\b/,
                url: "admin.html",
                label: "Admin Panel"
            },
            {
                re: /\b(dashboard|home|main\s+screen|overview\s+page)\b/,
                url: "dashboard.html",
                label: "Dashboard"
            }
        ];

        var tabRoutes = [
            { patterns: [/\b(report analysis|reports|report|lab report|medical report)\b/], url: "reports.html", label: "Report Analysis" },
            { patterns: [/\b(emergency coordination|emergency resources|emergency|ambulance|sos)\b/], url: "emergency.html", label: "Emergency Coordination" },
            { patterns: [/\b(hospital resources|hospital resource|hospitals|hospital|resources|beds|icu)\b/], url: "resources.html", label: "Hospital Resources" },
            { patterns: [/\b(ai health assistant|health assistant|ai assistant|assistant|ai chat|chatbot|talk to ai)\b/], url: "assistant.html", label: "AI Health Assistant" },
            { patterns: [/\b(admin panel|administration|admin)\b/], url: "admin.html", label: "Admin Panel" },
            { patterns: [/\b(dashboard|home|main menu|overview)\b/], url: "dashboard.html", label: "Dashboard" }
        ];

        var wordCount = lower.split(/\s+/).length;
        var hasNavIntent = /\b(navigate(\s+me)?\s+to|go\s+(back\s+)?to|take\s+me\s+to|bring\s+me\s+to|switch\s+to|move\s+to|redirect(\s+me)?\s+to|open(\s+up)?|show(\s+me)?|visit)\b/.test(lower);

        // Distinguish clinical medical questions (e.g., "What should I do in chest pain emergency?") from website tasks
        var isClinicalQuestion = /^(what\s+is|what\s+are|what\s+should|why\s+|explain\s+my|symptoms\s+of|side\s+effects\s+of|dosage\s+of|tell\s+me\s+about\s+(paracetamol|metformin|fever|dehydration|cough))\b/.test(lower) && !hasNavIntent;
        if (isClinicalQuestion) return null;

        for (var w = 0; w < websiteTaskRoutes.length; w++) {
            if (websiteTaskRoutes[w].re.test(lower)) {
                return { url: websiteTaskRoutes[w].url, label: websiteTaskRoutes[w].label };
            }
        }

        for (var i = 0; i < tabRoutes.length; i++) {
            var route = tabRoutes[i];
            var matched = route.patterns.some(function (re) { return re.test(lower); });
            if (matched && (hasNavIntent || wordCount <= 4)) {
                return route;
            }
        }
        return null;
    }

    function executeLogoutByVoice() {
        playTone("nav");
        localStorage.removeItem("medichain_auth");
        sessionStorage.removeItem("medichain_auth");
        sessionStorage.removeItem("medichain_welcomed_once");
        speakText("Yes, logging you out now and returning to the login page.", {
            onDone: function () { window.location.replace("login.html"); }
        });
    }

    function explainWhatIsHappening() {
        var key = getCurrentPageKey();
        if (key === "dashboard") {
            readCurrentPageSummary();
            return;
        }
        if (key === "assistant") {
            var msgs = document.querySelectorAll("#chatMessages .bot-message");
            var prefix = "You are in the AI Health Assistant. There are " + msgs.length + " assistant replies on screen. You can ask any health question, upload a medicine photo, or say any tab name to navigate. ";
            var last = msgs.length ? msgs[msgs.length - 1] : null;
            var btn = last ? last.querySelector(".speak-aloud-btn") : null;
            var extra = (btn && btn.dataset.speechText) ? ("Latest response: " + btn.dataset.speechText) : "";
            speakText(prefix + extra);
            return;
        }
        readCurrentPageSummary();
    }

    /**
     * Handles global website commands from EITHER Spacebar voice OR Assistant chatbox.
     * Returns true if handled locally; false if it should proceed as a clinical AI chat query.
     */
    function handleGlobalCommand(rawText, options) {
        options = options || {};
        var raw = (rawText || "").trim();
        var lower = raw.toLowerCase().replace(/[.,!?]+$/g, "").trim();
        if (!lower) return false;

        // 1. Stop / Silence command
        if (/^(stop|quiet|silence|mute|cancel|stop speaking|be quiet)$/.test(lower)) {
            stopAllSpeech();
            playTone("nav");
            speakText("Stopped.");
            return true;
        }

        // 2. Logout / Sign out
        if (/\b(log\s*out|sign\s*out|logout|signout)\b/.test(lower)) {
            executeLogoutByVoice();
            return true;
        }

        // 3. Change Mode / Standard View / Entry Screen
        if (/\b(change mode|switch mode|mode selection|welcome screen|choose mode)\b/.test(lower)) {
            playTone("nav");
            speakText("Opening mode selection screen.", {
                onDone: function () { window.location.href = "index.html?choose=1"; }
            });
            return true;
        }
        if (/\b(standard mode|standard view|exit accessibility|turn off accessibility)\b/.test(lower)) {
            playTone("nav");
            speakText("Switching to Standard visual mode.", {
                onDone: function () { api.switchToStandard(); }
            });
            return true;
        }

        // 4. Current Location ("Where am I currently?", "In which tab am I?")
        if (detectCurrentLocationQuestion(lower)) {
            playTone("nav");
            speakText(getCurrentTabMessage());
            return true;
        }

        // 5. Screen Guide / "What is on this screen" / "What to click" / "Where to click" / Page Summary
        if (/\b(what\s*(is|all\s*is|\'s)?\s*(on\s*(this\s*)?(screen|page|tab)|here|there|happening|going\s*on)|what\s+does\s+this\s+page\s+do|what\s+can\s+i\s+(do|click)|what\s+to\s+click|where\s+(to|should\s+i)\s+click|tell\s+me\s+what\s*(all\s*)?(is\s+here|to\s+click)|explain\s+this\s+(page|screen)|guide\s+me|voice\s+guide|what\s+is\s+medichain)\b/.test(lower) ||
            /^(read|read page|read summary|read screen|read report|read result|summary|status|repeat|read again|guide)$/.test(lower)) {
            playTone("nav");
            if (/\b(what\s*(is|all\s*is|\'s)?\s*(on\s*(this\s*)?(screen|page|tab)|here|there)|what\s+can\s+i\s+click|what\s+to\s+click|where\s+(to|should\s+i)\s+click|tell\s+me\s+what|guide|buttons)\b/.test(lower)) {
                speakText(buildLiveScreenGuide());
            } else {
                explainWhatIsHappening();
            }
            return true;
        }

        // 6. UI / Accessibility Utility Commands
        if (/\b(zoom in|bigger text|increase font|larger text)\b/.test(lower)) {
            api.cycleFont();
            return true;
        }
        if (/\b(high contrast|dark mode|toggle contrast|change contrast)\b/.test(lower)) {
            api.toggleContrast();
            return true;
        }
        if (/\b(slower|slow down|speak slowly|too fast|faster|normal speed|change speed|voice speed)\b/.test(lower)) {
            api.cycleSpeed();
            return true;
        }
        if (/\b(toggle auto speak|auto speak off|auto speak on|turn off auto speak|turn on auto speak)\b/.test(lower)) {
            api.toggleAutoSpeak();
            return true;
        }
        if (/\b(open menu|quick menu|show tabs|list tabs|all tabs)\b/.test(lower)) {
            toggleQuickMenuOverlay();
            return true;
        }
        if (getCurrentPageKey() === "assistant" && /\b(clear chat|clear conversation|reset chat)\b/.test(lower) && typeof global.clearChat === "function") {
            global.clearChat();
            playTone("nav");
            speakText("Chat cleared.");
            return true;
        }

        // 7. Quick Help
        if (/^(help|options|commands|what can i say)$/.test(lower)) {
            speakText(buildLiveScreenGuide());
            return true;
        }

        // 8. Website Navigation / Task Questions ("navigate me to...", "where can I upload report?", etc.)
        var currentKey = getCurrentPageKey();
        var navTarget = detectNavigationTarget(lower);
        if (navTarget) {
            if (navTarget.url.indexOf(currentKey) === 0 && !options.allowSamePageNotice) {
                playTone("nav");
                speakText("You are already in the " + navTarget.label + " tab. " + (currentKey === "reports" ? "Press Spacebar and say Click Choose File to open File Explorer, or say Click Analyze Report, or What is on this screen." : ""), {
                    onDone: function () { }
                });
                return { handled: true, message: "📍 You are already in the " + navTarget.label + " tab." };
            }
            if (navTarget.url.indexOf(currentKey) !== 0) {
                playTone("nav");
                sessionStorage.setItem("medichain_navigated_tab", navTarget.label);
                sessionStorage.setItem("medichain_welcomed_once", "true");
                showA11yStatus("🧭 Navigating to " + navTarget.label + " tab...");
                setTimeout(function () {
                    window.location.href = navTarget.url;
                }, 120);
                return { handled: true, message: "🧭 You are navigated to " + navTarget.label + " tab." };
            }
        }

        return false;
    }

    function routeSpokenCommand(transcript) {
        var raw = (transcript || "").trim();
        var lower = raw.toLowerCase().replace(/[.,!?]+$/g, "").trim();
        if (!lower) {
            playTone("error");
            speakText("I did not catch that. Please press Spacebar and speak your command again.");
            return;
        }

        showA11yStatus('🎙️ Heard: "' + raw + '"');

        var currentKey = getCurrentPageKey();

        // Page-Specific Voice Actions on Report Analysis BEFORE generic nav matching
        if (currentKey === "reports") {
            var isOtherTabNav = /\b(dashboard|home|assistant|emergency|ambulance|sos|hospital|resources|admin|log\s*out|logout|sign\s*out|slower|faster|speed|zoom|contrast|standard)\b/.test(lower);
            var isReportSectionSelf = /\b(report\s+analysis(\s+(tab|page|section))?|reports?\s+(tab|page|section))\b/.test(lower);

            if (!isOtherTabNav && !isReportSectionSelf) {
                if (/\b(list|what|show|read)\s+(my\s+|all\s+)?(reports?|files?|folders?)\b/.test(lower) || /\b(what\s*(is|all\s*is)?\s*(inside|in\s+this\s+folder|in\s+file\s+explorer))\b/.test(lower)) {
                    if (typeof global.describeExplorerLocation === "function") {
                        playTone("nav");
                        global.describeExplorerLocation();
                        return;
                    }
                }
                if (/^(next|next\s+(item|file|folder|report)|move\s+down|down)$/.test(lower)) {
                    if (typeof global.moveExplorerFocus === "function") {
                        playTone("nav");
                        global.moveExplorerFocus(1);
                        return;
                    }
                }
                if (/^(previous|prev|previous\s+(item|file|folder|report)|move\s+up|up)$/.test(lower)) {
                    if (typeof global.moveExplorerFocus === "function") {
                        playTone("nav");
                        global.moveExplorerFocus(-1);
                        return;
                    }
                }
                if (/^(go\s+back|back|parent(\s+folder)?|up\s+(one\s+)?(folder|level)|previous\s+folder)$/.test(lower)) {
                    if (typeof global.goBackExplorerFolder === "function") {
                        playTone("nav");
                        global.goBackExplorerFolder();
                        return;
                    }
                }
                if (/\b(switch\s+folder|change\s+folder|different\s+folder)\b/.test(lower)) {
                    if (typeof global.openReportsFileExplorer === "function") {
                        playTone("success");
                        global.openReportsFileExplorer(true, false, true);
                        return;
                    }
                }
                if (/\b(file\s*explorer|open\s+explorer|browse|upload(\s+a|\s+my)?\s*(report|file)?|choose\s+file|pick\s+file)\b/.test(lower) && !(typeof global.hasReportMatchForVoice === "function" && global.hasReportMatchForVoice(raw))) {
                    if (typeof global.openReportsFileExplorer === "function") {
                        playTone("success");
                        global.openReportsFileExplorer(true, false);
                        return;
                    }
                }
                if (/^(open|open\s+(this|it)|click|click\s+(this|it)|select\s+(this|it))$/.test(lower)) {
                    if (typeof global.activateFocusedExplorerItem === "function") {
                        playTone("success");
                        global.activateFocusedExplorerItem(false);
                        return;
                    }
                }
                if ((/\b(select|choose|pick|open|click|upload|scan)\b/.test(lower) || (typeof global.hasReportMatchForVoice === "function" && global.hasReportMatchForVoice(raw))) && !/^(analyze|analyse|check|submit|start)(\s+report)?$/.test(lower) && !/\b(load\s+sample|add\s+report|compare\s+report)\b/.test(lower)) {
                    if (typeof global.selectReportByVoice === "function") {
                        var alsoAnalyze = /\b(analyze|analyse|scan)\b/.test(lower);
                        playTone("success");
                        global.selectReportByVoice(raw, alsoAnalyze);
                        return;
                    }
                }
                if (/^(analyze|analyse|check|submit|start)(\s+(the\s+|my\s+)?report)?$/.test(lower) || /\b(analyze|analyse)\s+(this\s+|the\s+|my\s+)?report\b/.test(lower)) {
                    var abtn = document.getElementById("analyzeBtn");
                    if (abtn) {
                        playTone("success");
                        abtn.click();
                        return;
                    }
                }
            }
        }

        // Run unified website/navigation/logout/status command handler
        var handled = handleGlobalCommand(raw, { allowSamePageNotice: false });
        if (handled) return;

        // Universal voice click command ("click load sample reports", "click add report", "click analyze", etc.)
        if (/^(please\s+)?(click|press|tap|hit)\b/.test(lower) || /\b(load\s+sample\s+reports?|sample\s+reports?|add\s+report|compare\s+reports?|refresh\s+data|use\s+current\s+location|explore\s+assistant|view\s+resources|manage\s+emergency)\b/.test(lower)) {
            if (tryClickElementByVoice(raw)) {
                return;
            }
        }

        // Remaining Page-Specific Voice Actions
        if (currentKey === "reports") {
            if (/\b(upload|choose|select|pick|file|explorer)\b/.test(lower)) {
                if (typeof global.openReportsFileExplorer === "function") {
                    playTone("success");
                    global.openReportsFileExplorer(true, false);
                    return;
                }
            }
            if (/\b(analyze|analyse|check|submit|start)\b/.test(lower)) {
                var abtn2 = document.getElementById("analyzeBtn");
                if (abtn2) {
                    playTone("success");
                    speakText("Clicking Analyze Report.");
                    abtn2.click();
                    return;
                }
            }
        }

        if (currentKey === "assistant") {
            if (/^(upload|scan|attach|camera|add file|scan medicine)$/.test(lower) || /\b(scan medicine|upload image|attach file)\b/.test(lower)) {
                var fileInp = document.getElementById("assistantFileInput");
                if (fileInp) {
                    playTone("success");
                    speakText("Opening medicine and report upload picker.");
                    fileInp.click();
                    return;
                }
            }
            var chatInput = document.getElementById("userInput");
            if (chatInput && typeof global.sendMessage === "function") {
                chatInput.value = raw;
                playTone("success");
                global.sendMessage();
                return;
            }
        }

        if (currentKey === "emergency") {
            var emgDesc = document.getElementById("emgDesc");
            var emgType = document.getElementById("emgType");
            if (/\b(chest|heart|cardiac)\b/.test(lower) && emgType) emgType.value = "Cardiac Emergency";
            else if (/\b(accident|road|crash)\b/.test(lower) && emgType) emgType.value = "Road Accident";
            if (emgDesc) {
                emgDesc.value = raw;
                playTone("success");
                speakText("Filled emergency description: " + raw + ". Press Tab to review and submit.");
                return;
            }
        }

        // Cross-tab health question fallback (always addressed, never goes blank!)
        playTone("success");
        localStorage.setItem("medichain_pending_voice_query", raw);
        speakText("Taking your question to the AI Health Assistant section.", {
            onDone: function () { window.location.href = "assistant.html"; }
        });
    }

    function startSpacebarVoiceCommand() {
        if (isVoiceCapturing) {
            if (activeVoiceRec) {
                try { activeVoiceRec.stop(); } catch (e) { }
            }
            return;
        }

        // Stop any active speech before opening mic
        stopAllSpeech();

        var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            playTone("error");
            speakText("Speech recognition is unavailable in this browser. Use Tab and Enter, or click Read Page.");
            return;
        }

        if (typeof navigator.onLine !== "undefined" && !navigator.onLine) {
            playTone("error");
            speakText("Offline mode. Voice recognition needs internet, but you can press Escape for the keyboard menu or click Read Page.");
            return;
        }

        playTone("listen");
        isVoiceCapturing = true;
        var didGetResult = false;
        var didGetError = false;
        showA11yStatus("🔴 Listening... Speak any command, question, or tab name");

        try {
            activeVoiceRec = new SpeechRecognition();
            activeVoiceRec.lang = getActiveSpeechLang();
            activeVoiceRec.interimResults = false;
            activeVoiceRec.maxAlternatives = 1;

            activeVoiceRec.onresult = function (event) {
                didGetResult = true;
                isVoiceCapturing = false;
                var transcript = event.results && event.results[0] && event.results[0][0]
                    ? event.results[0][0].transcript
                    : "";
                routeSpokenCommand(transcript);
            };

            activeVoiceRec.onerror = function (err) {
                didGetError = true;
                isVoiceCapturing = false;
                playTone("error");
                if (err && err.error === "network") {
                    showA11yStatus("⚠️ Offline: Use Escape Menu / Read Page");
                    speakText("Voice recognition requires internet. Press Escape for the keyboard tab menu or click Read Page.");
                } else if (err && err.error === "not-allowed") {
                    showA11yStatus("🚫 Mic blocked: Allow microphone in browser URL bar");
                    speakText("Microphone is blocked. Please allow microphone access in browser settings.");
                } else {
                    showA11yStatus("⚠️ Could not hear clearly. Press Spacebar to try again.");
                    speakText("I could not hear clearly. Please press Spacebar and speak your command again.");
                }
            };

            activeVoiceRec.onend = function () {
                isVoiceCapturing = false;
                // Never go blank if microphone closed without capturing speech or triggering an error
                if (!didGetResult && !didGetError) {
                    playTone("error");
                    showA11yStatus("⚠️ No speech detected. Press Spacebar and speak your command.");
                    speakText("I did not hear any command. Please press Spacebar and speak again.");
                }
            };

            activeVoiceRec.start();
        } catch (e) {
            isVoiceCapturing = false;
            playTone("error");
            speakText("Unable to start the microphone. Please check permissions or press Escape for the keyboard menu.");
        }
    }

    // -------------------------------------------------------------------------
    // 5. ACCESSIBLE QUICK-TAB MENU (Escape Key for Offline / Keyboard Users)
    // -------------------------------------------------------------------------
    function toggleQuickMenuOverlay() {
        var existing = document.getElementById("a11yQuickMenuOverlay");
        if (existing) {
            existing.remove();
            stopAllSpeech();
            return;
        }

        var overlay = document.createElement("div");
        overlay.id = "a11yQuickMenuOverlay";
        overlay.className = "a11y-quick-menu-overlay";
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        overlay.setAttribute("aria-label", "Quick Accessible Tab Menu");

        overlay.innerHTML =
            '<div class="a11y-quick-menu-card">' +
            '  <h2>🧭 Quick Accessible Navigation</h2>' +
            '  <p>Use <strong>Tab / Arrow Keys</strong> to hear tabs and <strong>Enter</strong> to open, or press <strong>Escape</strong> to close.</p>' +
            '  <div class="a11y-quick-menu-list">' +
            '    <a href="dashboard.html" class="a11y-menu-link">🏠 Dashboard Overview</a>' +
            '    <a href="assistant.html" class="a11y-menu-link">🩺 AI Health Assistant &amp; Medicine Scanner</a>' +
            '    <a href="reports.html" class="a11y-menu-link">📄 Medical Report Analysis</a>' +
            '    <a href="resources.html" class="a11y-menu-link">🏥 Hospital Beds &amp; ICU Resources</a>' +
            '    <a href="emergency.html" class="a11y-menu-link">🚨 Emergency Coordination &amp; SOS</a>' +
            '    <a href="admin.html" class="a11y-menu-link">⚙️ Admin Panel</a>' +
            '    <button type="button" class="a11y-menu-link a11y-menu-close" onclick="MedichainA11y.toggleQuickMenu()">✕ Close Menu (Escape)</button>' +
            '  </div>' +
            '</div>';

        document.body.appendChild(overlay);
        var firstLink = overlay.querySelector(".a11y-menu-link");
        if (firstLink) firstLink.focus();

        var links = Array.prototype.slice.call(overlay.querySelectorAll(".a11y-menu-link"));
        overlay.addEventListener("keydown", function (e) {
            var idx = links.indexOf(document.activeElement);
            if (e.key === "ArrowDown") {
                e.preventDefault();
                links[(idx + 1) % links.length].focus();
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                links[(idx - 1 + links.length) % links.length].focus();
            }
        });

        speakText("Quick tab menu opened. Use Up or Down arrow keys to choose a tab, and Enter to open.");
    }

    // -------------------------------------------------------------------------
    // 6. FLOATING ACCESSIBILITY TOOLBAR + VISUAL STATE APPLICATION
    // -------------------------------------------------------------------------
    function applyVisualClasses() {
        var accessible = isAccessibleMode();
        document.body.classList.toggle("a11y-active", accessible);
        document.body.classList.toggle("a11y-high-contrast", accessible && isHighContrast());

        document.body.classList.remove("a11y-font-100", "a11y-font-120", "a11y-font-140");
        if (accessible) {
            document.body.classList.add("a11y-font-" + getFontScale());
        }
    }

    function showA11yStatus(msg) {
        if (!lastStatusBubble) lastStatusBubble = document.getElementById("a11yStatusText");
        if (lastStatusBubble) lastStatusBubble.textContent = msg;
    }

    function injectAccessibilityToolbar() {
        var main = document.querySelector("main.main-content") || document.body;

        if (!isAccessibleMode()) {
            // Subtle non-intrusive switch pill in Standard Mode so users can switch anytime
            var topbar = document.querySelector("header.topbar > div:last-child");
            if (topbar && !document.getElementById("btnEnableA11yMode")) {
                var pill = document.createElement("button");
                pill.type = "button";
                pill.id = "btnEnableA11yMode";
                pill.className = "a11y-switch-pill";
                pill.innerHTML = '<span aria-hidden="true">♿</span> <span>Accessibility</span>';
                pill.title = "Enable Visually Impaired Accessibility Mode";
                pill.onclick = function () {
                    localStorage.setItem("medichain_mode", "accessible");
                    localStorage.setItem("medichain_autospeak", "true");
                    localStorage.setItem("medichain_a11y_contrast", "true");
                    window.location.reload();
                };
                topbar.insertBefore(pill, topbar.firstChild);
            }
            return;
        }

        // Keep Accessibility features running silently in the background without rendering a visible toolbar box
        if (!document.getElementById("a11yStatusText")) {
            var liveRegion = document.createElement("div");
            liveRegion.id = "a11yStatusText";
            liveRegion.setAttribute("role", "status");
            liveRegion.setAttribute("aria-live", "polite");
            liveRegion.style.cssText = "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;";
            liveRegion.textContent = "Accessibility active. Press SPACEBAR to say any tab name or command.";
            main.appendChild(liveRegion);
            lastStatusBubble = liveRegion;
        }
    }

    // -------------------------------------------------------------------------
    // 7. AUTO-SPEAK OBSERVERS & ARIA ENHANCEMENTS ACROSS ALL TABS
    // -------------------------------------------------------------------------
    function enhanceSemantics() {
        var main = document.querySelector("main.main-content");
        if (main) {
            main.id = main.id || "mainContent";
            main.setAttribute("tabindex", "-1");
        }
        // Add Skip to Main Content link
        if (!document.querySelector(".a11y-skip-link") && main) {
            var skip = document.createElement("a");
            skip.href = "#" + main.id;
            skip.className = "a11y-skip-link";
            skip.textContent = "Skip to Main Content";
            document.body.insertBefore(skip, document.body.firstChild);
        }

        // Hide decorative nav emojis from screen readers so NVDA reads clean labels
        document.querySelectorAll(".nav-icon, .icon").forEach(function (el) {
            el.setAttribute("aria-hidden", "true");
        });

        // Mark active sidebar nav item
        document.querySelectorAll(".sidebar a.active").forEach(function (a) {
            a.setAttribute("aria-current", "page");
        });

        // Ensure ARIA live regions exist on dynamic output blocks
        var chatBox = document.getElementById("chatMessages");
        if (chatBox) chatBox.setAttribute("aria-live", "polite");

        var analysisBox = document.getElementById("analysisResult");
        if (analysisBox) analysisBox.setAttribute("aria-live", "polite");
    }

    function attachAutoObservers() {
        if (!isAccessibleMode()) return;

        // 1. Auto-speak new AI Assistant bot replies
        var chatBox = document.getElementById("chatMessages");
        if (chatBox) {
            var chatObserver = new MutationObserver(function (mutations) {
                if (!isAutoSpeakEnabled()) return;
                mutations.forEach(function (m) {
                    m.addedNodes.forEach(function (node) {
                        if (node.nodeType === 1 && node.classList.contains("bot-message") && !node.classList.contains("chat-typing")) {
                            setTimeout(function () {
                                var btn = node.querySelector(".speak-aloud-btn");
                                if (btn && typeof global.toggleSpeech === "function") {
                                    global.toggleSpeech(btn);
                                } else {
                                    speakText(node.innerText || node.textContent);
                                }
                            }, 200);
                        }
                    });
                });
            });
            chatObserver.observe(chatBox, { childList: true });
        }

        // 2. Auto-speak Report Analysis results when updated
        var analysisBox = document.getElementById("analysisResult");
        if (analysisBox) {
            var reportObserver = new MutationObserver(function () {
                if (!isAutoSpeakEnabled()) return;
                var text = (analysisBox.innerText || "").trim();
                if (text && text.indexOf("will appear here") === -1 && text.indexOf("Analyzing") === -1) {
                    setTimeout(function () {
                        var btn = analysisBox.querySelector(".speak-aloud-btn");
                        if (btn && btn.dataset.speechText) {
                            speakText("Report analysis complete. " + btn.dataset.speechText);
                        } else {
                            speakText(text);
                        }
                    }, 220);
                }
            });
            reportObserver.observe(analysisBox, { childList: true, subtree: true });
        }

        // 2b. Auto-speak Multi-Report Comparison summary when rendered
        var compareBox = document.getElementById("comparisonResultsContainer");
        if (compareBox) {
            var compareObserver = new MutationObserver(function () {
                if (!isAutoSpeakEnabled()) return;
                if (compareBox.style.display !== "none" && compareBox.innerText && compareBox.innerText.trim().length > 20) {
                    setTimeout(function () {
                        speakText("Multi-report comparison ready. " + compareBox.innerText.trim().slice(0, 600));
                    }, 260);
                }
            });
            compareObserver.observe(compareBox, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
        }

        // 3. Spoken focus feedback when Tabbing through controls
        document.addEventListener("focusin", function (e) {
            if (!isAccessibleMode() || !isAutoSpeakEnabled()) return;
            var el = e.target;
            if (!el || el.tagName === "BODY" || el.tagName === "MAIN") return;
            if (el.closest("#medichainA11yBar")) return;

            var tag = el.tagName;
            if (tag === "A" || tag === "BUTTON" || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") {
                var label = "";
                if (tag === "INPUT" && el.type === "file") {
                    label = (el.id === "reportFile" ? "Choose File" : "Choose Report File") +
                        ". Press Spacebar to use the voice assistant to pick or analyze a report.";
                } else {
                    label = el.getAttribute("aria-label") || el.getAttribute("title") || el.innerText || el.placeholder || "";
                    label = cleanSpeechText(label);
                    if (!label && el.id) {
                        var lbl = document.querySelector('label[for="' + el.id + '"]');
                        if (lbl) label = cleanSpeechText(lbl.innerText);
                    }
                    if (label) {
                        if (tag === "BUTTON") label += " button. Press Spacebar to use the voice assistant.";
                        else if (tag === "A") label = "Link: " + label + ". Press Spacebar and say " + label + " to open.";
                    }
                }
                if (label) {
                    clearTimeout(lastSpokenTimeout);
                    lastSpokenTimeout = setTimeout(function () {
                        if (!isVoiceCapturing) {
                            speakText(label);
                        }
                    }, 180);
                }
            }
        });
    }

    function attachGlobalKeyboardShortcuts() {
        if (!isAccessibleMode()) return;

        window.addEventListener("keydown", function (e) {
            var active = document.activeElement;
            var tag = (active && active.tagName || "").toUpperCase();
            var isTyping = (tag === "INPUT" && active.type !== "button" && active.type !== "submit" && active.type !== "file") ||
                tag === "TEXTAREA" || tag === "SELECT";

            if (e.code === "Escape") {
                if (global._a11yPendingExplorerAction) {
                    global._a11yPendingExplorerAction = null;
                    e.preventDefault();
                    playTone("nav");
                    speakText("Cancelled opening File Explorer.");
                    return;
                }
                var menuOpen = document.getElementById("a11yQuickMenuOverlay");
                if (menuOpen) {
                    e.preventDefault();
                    toggleQuickMenuOverlay();
                    return;
                }
                if (window.speechSynthesis && window.speechSynthesis.speaking) {
                    e.preventDefault();
                    stopAllSpeech();
                    playTone("nav");
                    showA11yStatus("Speech stopped. Press Escape again to open Quick Tab Menu.");
                    return;
                }
                e.preventDefault();
                toggleQuickMenuOverlay();
                return;
            }

            if (global._a11yPendingExplorerAction && (e.code === "Space" || e.code === "Enter") && !isTyping) {
                e.preventDefault();
                var pendingAction = global._a11yPendingExplorerAction;
                global._a11yPendingExplorerAction = null;
                if (typeof global.openReportsFileExplorer === "function") {
                    global.openReportsFileExplorer(pendingAction === "folder" || pendingAction === "reconnect", true);
                }
                return;
            }

            if (getCurrentPageKey() === "reports" && (e.code === "KeyO" || e.code === "KeyF") && !isTyping && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault();
                if (typeof global.openReportsFileExplorer === "function") {
                    global.openReportsFileExplorer(true, true);
                }
                return;
            }

            if (e.code === "Space" && !isTyping) {
                if (tag === "BUTTON" || tag === "A") {
                    // Let Enter click focused button, or if on toolbar Voice Command button, trigger voice
                    if (active.getAttribute("onclick") && active.getAttribute("onclick").indexOf("startVoice") === -1) {
                        return;
                    }
                }
                e.preventDefault();
                startSpacebarVoiceCommand();
            }
        });

        // Prevent native Spacebar keyup from opening OS File Explorer when focus is on <input type="file">
        window.addEventListener("keyup", function (e) {
            if (e.code === "Space") {
                var active = document.activeElement;
                if (active && active.tagName === "INPUT" && active.type === "file") {
                    e.preventDefault();
                }
            }
        });
    }

    function handlePendingCrossTabVoiceQuery() {
        if (getCurrentPageKey() !== "assistant") return;
        var pending = localStorage.getItem("medichain_pending_voice_query");
        if (!pending) return;
        localStorage.removeItem("medichain_pending_voice_query");

        setTimeout(function () {
            var inp = document.getElementById("userInput");
            if (inp && typeof global.sendMessage === "function") {
                inp.value = pending;
                global.sendMessage();
            }
        }, 650);
    }

    // -------------------------------------------------------------------------
    // PUBLIC API
    // -------------------------------------------------------------------------
    var api = {
        isAccessible: isAccessibleMode,
        speak: speakText,
        stop: stopAllSpeech,
        playTone: playTone,
        getIndianVoice: getIndianVoice,
        detectNavigationTarget: detectNavigationTarget,
        detectCurrentLocationQuestion: detectCurrentLocationQuestion,
        getCurrentTabMessage: getCurrentTabMessage,
        handleGlobalCommand: handleGlobalCommand,
        whereAmI: function () {
            playTone("nav");
            speakText(getCurrentTabMessage());
        },
        startVoice: startSpacebarVoiceCommand,
        readPage: readCurrentPageSummary,
        toggleQuickMenu: toggleQuickMenuOverlay,
        toggleAutoSpeak: function () {
            var next = !isAutoSpeakEnabled();
            localStorage.setItem("medichain_autospeak", next ? "true" : "false");
            var btn = document.getElementById("a11yAutoSpeakBtn");
            if (btn) {
                btn.textContent = "🗣️ Auto-Speak: " + (next ? "ON" : "OFF");
                btn.setAttribute("aria-pressed", String(next));
            }
            speakText(next ? "Auto speak turned on." : "Auto speak turned off.");
        },
        cycleSpeed: function () {
            var order = [0.72, 0.83, 0.95];
            var cur = getSpeechRate();
            var idx = order.indexOf(cur);
            var next = order[((idx === -1 ? 1 : idx) + 1) % order.length];
            localStorage.setItem("medichain_a11y_rate", String(next));
            var btn = document.getElementById("a11ySpeedBtn");
            if (btn) btn.textContent = "🐢 Speed: " + getSpeechRateLabel(next);
            speakText("Voice speed set to " + getSpeechRateLabel(next) + ".", { rate: next });
        },
        cycleFont: function () {
            var order = [100, 120, 140];
            var cur = getFontScale();
            var next = order[(order.indexOf(cur) + 1) % order.length];
            localStorage.setItem("medichain_a11y_font", String(next));
            applyVisualClasses();
            var btns = document.querySelectorAll("#medichainA11yBar button");
            btns.forEach(function (b) {
                if (b.textContent.indexOf("Zoom:") !== -1) b.textContent = "🔤 Zoom: " + next + "%";
            });
            speakText("Text zoom set to " + next + " percent.");
        },
        toggleContrast: function () {
            var next = !isHighContrast();
            localStorage.setItem("medichain_a11y_contrast", next ? "true" : "false");
            applyVisualClasses();
            speakText(next ? "High contrast dark theme enabled." : "Standard contrast colors enabled.");
        },
        switchToStandard: function () {
            stopAllSpeech();
            localStorage.setItem("medichain_mode", "standard");
            localStorage.setItem("medichain_autospeak", "false");
            window.location.reload();
        }
    };

    global.MedichainA11y = api;

    function initAccessibilityPackage() {
        applyVisualClasses();
        enhanceSemantics();
        injectAccessibilityToolbar();
        attachAutoObservers();
        attachGlobalKeyboardShortcuts();
        handlePendingCrossTabVoiceQuery();

        var navTab = sessionStorage.getItem("medichain_navigated_tab");
        if (isAccessibleMode() && (isAutoSpeakEnabled() || navTab)) {
            var hasPending = !!localStorage.getItem("medichain_pending_voice_query");
            if (!hasPending) {
                setTimeout(function () {
                    speakText(getPageGreeting(getCurrentPageKey()));
                }, 220);
            } else if (navTab) {
                sessionStorage.removeItem("medichain_navigated_tab");
            }
        } else if (navTab) {
            sessionStorage.removeItem("medichain_navigated_tab");
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initAccessibilityPackage);
    } else {
        initAccessibilityPackage();
    }
})(window);
