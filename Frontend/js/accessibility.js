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
        if (lastSpokenTimeout) {
            clearTimeout(lastSpokenTimeout);
            lastSpokenTimeout = null;
        }
        if (typeof global.stopSpeaking === "function") {
            try { global.stopSpeaking(); } catch (e) { }
        }
        if ("speechSynthesis" in window) {
            try { window.speechSynthesis.cancel(); } catch (e) { }
        }
    }

    var pendingAutoSpeech = null;
    var gestureUnlockAttached = false;

    function showAudioUnlockBanner() {
        if (!document.body || document.getElementById("a11yAudioUnlockBanner")) return;
        var banner = document.createElement("button");
        banner.id = "a11yAudioUnlockBanner";
        banner.type = "button";
        banner.style.cssText = "position:fixed;bottom:18px;right:18px;z-index:99999;padding:12px 16px;border-radius:10px;background:#0f172a;color:#fde047;border:2px solid #facc15;font-weight:700;font-size:13px;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,0.28);";
        banner.textContent = "🔊 Click here to enable Voice Audio";
        banner.onclick = function () {
            banner.remove();
            if (pendingAutoSpeech) {
                var queued = pendingAutoSpeech;
                pendingAutoSpeech = null;
                speakText(queued.text, queued.options);
            } else {
                speakText(getPageGreeting(getCurrentPageKey()));
            }
        };
        document.body.appendChild(banner);
    }

    function removeAudioUnlockBanner() {
        var b = document.getElementById("a11yAudioUnlockBanner");
        if (b) b.remove();
    }

    function attachSpeechUnlockHandler() {
        showAudioUnlockBanner();
        if (gestureUnlockAttached) return;
        gestureUnlockAttached = true;
        var unlock = function (ev) {
            if (ev && ev.type === "keydown" && ev.code === "Space") {
                // Spacebar activates the voice mic directly; don't talk over it
                pendingAutoSpeech = null;
                removeAudioUnlockBanner();
                gestureUnlockAttached = false;
                document.removeEventListener("pointerdown", unlock, true);
                document.removeEventListener("keydown", unlock, true);
                return;
            }
            gestureUnlockAttached = false;
            document.removeEventListener("pointerdown", unlock, true);
            document.removeEventListener("keydown", unlock, true);
            removeAudioUnlockBanner();
            if (pendingAutoSpeech) {
                var queued = pendingAutoSpeech;
                pendingAutoSpeech = null;
                speakText(queued.text, queued.options);
            }
        };
        document.addEventListener("pointerdown", unlock, true);
        document.addEventListener("keydown", unlock, true);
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
            removeAudioUnlockBanner();
            var hadActiveSpeech = Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);
            if (hadActiveSpeech) {
                window.speechSynthesis.cancel();
            }
            if (window.speechSynthesis.paused) {
                window.speechSynthesis.resume();
            }

            var runSpeak = function () {
                if (myToken !== activeSpeechToken) return;

                whenVoicesReady(function () {
                    if (myToken !== activeSpeechToken) return;

                    var chunks = splitIntoSpeechChunks(clean);
                    var lang = options.lang || getActiveSpeechLang();
                    var voice = getIndianVoice(lang);
                    var rate = (typeof options.rate === "number") ? options.rate : getSpeechRate();
                    var finished = false;
                    var retriedLocalVoice = false;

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
                    // Keepalive ONLY for remote/network voices; Windows local SAPI voices can freeze on pause/resume
                    if (voice && voice.localService === false) {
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
                    }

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

                        var chunkStarted = false;
                        var startWatchdog = null;
                        // Only apply stall watchdog to remote/network voices; never cancel warm-up of local system voices
                        if (voice && voice.localService === false) {
                            startWatchdog = setTimeout(function () {
                                if (chunkStarted || myToken !== activeSpeechToken || retriedLocalVoice) return;
                                retriedLocalVoice = true;
                                try { window.speechSynthesis.cancel(); } catch (e) { }
                                var allVoices = window.speechSynthesis.getVoices() || [];
                                voice = allVoices.find(function (v) {
                                    return v.localService && v.lang && v.lang.toLowerCase().startsWith("en");
                                }) || allVoices.find(function (v) { return v.localService; }) || null;
                                setTimeout(function () {
                                    if (myToken === activeSpeechToken) speakChunkAt(idx);
                                }, 50);
                            }, 2600);
                        }

                        u.onstart = function () {
                            chunkStarted = true;
                            if (startWatchdog) clearTimeout(startWatchdog);
                        };
                        u.onend = function () {
                            if (startWatchdog) clearTimeout(startWatchdog);
                            if (myToken !== activeSpeechToken) return;
                            speakChunkAt(idx + 1);
                        };
                        u.onerror = function (err) {
                            if (startWatchdog) clearTimeout(startWatchdog);
                            var errCode = err && err.error ? err.error : "";
                            if (errCode === "canceled" || errCode === "interrupted") {
                                clearSpeechKeepAlive();
                                return;
                            }
                            if (errCode === "not-allowed") {
                                isSpeakingSequence = false;
                                clearSpeechKeepAlive();
                                pendingAutoSpeech = { text: clean, options: options };
                                attachSpeechUnlockHandler();
                                showA11yStatus("🔇 Tap anywhere or press Spacebar to enable voice audio.");
                                return;
                            }
                            if (!retriedLocalVoice && voice && voice.localService === false) {
                                retriedLocalVoice = true;
                                var allVoices = window.speechSynthesis.getVoices() || [];
                                var localFallback = allVoices.find(function (v) {
                                    return v.localService && v.lang && v.lang.toLowerCase().startsWith("en");
                                }) || allVoices.find(function (v) { return v.localService; }) || null;
                                if (localFallback) {
                                    voice = localFallback;
                                    speakChunkAt(idx);
                                    return;
                                }
                            }
                            if (myToken !== activeSpeechToken) return;
                            speakChunkAt(idx + 1);
                        };

                        global._a11yActiveUtterance = u;
                        window.speechSynthesis.speak(u);
                        if (window.speechSynthesis.paused) {
                            window.speechSynthesis.resume();
                        }
                    }

                    speakChunkAt(0);

                    // Safety fallback if browser speech synthesis hangs silently
                    if (options.onDone) {
                        setTimeout(finishCallback, Math.max(5500, clean.length * 115));
                    }
                });
            };

            // Preserve synchronous user gesture stack whenever nothing was actively speaking
            if (hadActiveSpeech) {
                setTimeout(runSpeak, 45);
            } else {
                runSpeak();
            }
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
        if (path.indexOf("dispatch") !== -1) return "dispatch";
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
            dispatch: "Emergency Dispatch",
            emergency: "Emergency Coordination",
            reports: "Report Analysis",
            admin: "Admin Dashboard"
        };
        return tabNames[pageKey || getCurrentPageKey()] || "MEDICHAIN";
    }

    function getPortalRoleKey() {
        try {
            var raw = localStorage.getItem("medichain_auth") || sessionStorage.getItem("medichain_auth");
            var parsed = raw ? JSON.parse(raw) : null;
            return parsed && parsed.roleKey ? String(parsed.roleKey).toLowerCase() : "patient";
        } catch (e) {
            return "patient";
        }
    }

    function getTabContentsDescription(pageKey) {
        var key = pageKey || getCurrentPageKey();
        var descriptions = {
            dashboard: "The 3 core features here are AI Health Assistant, Emergency Coordination, and AI Preliminary Report Analysis. Press Spacebar to speak any tab name, or say Close MEDICHAIN anytime to exit.",
            assistant: "Press Spacebar anytime and speak your health or medicine question directly to chat with the AI Health Assistant. At the bottom of the screen, you can also click the message text box to type and press Enter, click the plus Add File button on the bottom left of the box to upload a medicine image or report, click the Microphone button to dictate, or click Send. You can also say Speak Out Loud or Clear Chat.",
            resources: "Here you have bed availability, ICU beds, doctors on duty, ambulances, search and category filter, and the resource details table.",
            emergency: "Here you can select Emergency Type or Other, set location using GPS or voice, choose a nearby hospital, and send your emergency request to the Admin Dispatch Portal.",
            dispatch: "Here you have Emergency Dispatch Overview and the Emergency Response Dispatch Queue to dispatch ambulances and resolve cases.",
            reports: "Here you have Upload Medical Report, Analyze Report button, and Preliminary Analysis. Press Spacebar and say Open File Explorer to choose files or a folder, or say Select followed by your report name.",
            admin: "Here you have Hospital Overview, Register a New Hospital form, and Registered Hospitals table."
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
        var extraGuide = key === "assistant"
            ? " To chat by voice, press Spacebar anywhere on the page and speak your health question directly, or say Upload to attach a medicine photo or report. Say Click followed by any button name to press it, Stop to pause speech, or Close MEDICHAIN to exit."
            : " Press Spacebar anytime and say Click followed by any button name, Stop to pause speech, or Close MEDICHAIN to exit.";
        return "You are on the " + tabLabel + " screen. " + desc + btnListText + extraGuide;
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
                global.openReportsFileExplorer(false, false);
                return true;
            }
            speakText("Opening File Explorer for " + best.label + ". On the left side are Desktop, Downloads, and Documents; select your PDF or image report file on the right and click Open or press Enter to upload it. Press Spacebar once back in MEDICHAIN anytime.");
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
            parts.push("Say Assistant, Emergency, or Report Analysis to switch tabs.");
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
        } else if (key === "emergency" || key === "dispatch") {
            var et = document.getElementById("emgTotal");
            var ea = document.getElementById("emgActive");
            var ed = document.getElementById("emgDispatched");
            var er = document.getElementById("emgResolved");
            parts.push(key === "dispatch" ? "Emergency Dispatch Summary." : "Emergency Coordination Summary.");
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
                parts.push("No assistant messages yet. Press Spacebar and speak your health question directly to chat, or click the message box at the bottom.");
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
    function detectNavigationTarget(text, options) {
        options = options || {};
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
                re: /\b(request|call|send|book|get|need|dispatch|where.*ambulance|where.*sos|where.*emergency|how.*emergency).*\b(emergency|ambulance|sos|dispatch)\b|\b(emergency\s+(resources|section|tab|page|dispatch))\b/,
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
            { patterns: [/\b(emergency dispatch|emergency coordination|emergency resources|emergency|ambulance|sos)\b/], url: "emergency.html", label: "Emergency Coordination" },
            { patterns: [/\b(hospital resources|hospital resource|hospitals|hospital|resources|beds|icu)\b/], url: "resources.html", label: "Hospital Resources" },
            { patterns: [/\b(ai health assistant|health assistant|ai assistant|assistant|ai chat|chatbot|talk to ai)\b/], url: "assistant.html", label: "AI Health Assistant" },
            { patterns: [/\b(admin dashboard|admin panel|administration|admin)\b/], url: "admin.html", label: "Admin Dashboard" },
            { patterns: [/\b(dashboard|home|main menu|overview)\b/], url: "dashboard.html", label: "Dashboard" }
        ];

        var wordCount = lower.split(/\s+/).length;
        var hasNavIntent = /\b(navigate(\s+me)?\s+to|go\s+(back\s+)?to|take\s+me\s+to|bring\s+me\s+to|switch\s+to|move\s+to|redirect(\s+me)?\s+to|open(\s+up)?|show(\s+me)?|visit)\b/.test(lower);

        // Distinguish clinical medical questions (or any chat query without explicit nav intent) from website tasks
        var isClinicalQuestion = /^(what\s+is|what\s+are|what\s+should|why\s+|explain\s+my|symptoms\s+of|side\s+effects\s+of|dosage\s+of|tell\s+me\s+about\s+(paracetamol|metformin|fever|dehydration|cough))\b/.test(lower) && !hasNavIntent;
        if (isClinicalQuestion) return null;
        if (options.chatContext && !hasNavIntent) return null;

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
        localStorage.removeItem("medichain_token");
        sessionStorage.removeItem("medichain_token");
        localStorage.removeItem("medichain_user");
        sessionStorage.removeItem("medichain_user");
        sessionStorage.removeItem("medichain_welcomed_once");
        speakText("Yes, logging you out now and returning to the login page.", {
            onDone: function () { window.location.replace("login.html"); }
        });
    }

    function attemptWindowCloseAll() {
        try { window.open("", "_self"); } catch (e) { }
        try { window.close(); } catch (e) { }
    }

    function renderClosedOverlayScreen() {
        if (!document.body || document.getElementById("medichainClosedOverlay")) return;
        document.body.innerHTML =
            '<div id="medichainClosedOverlay" role="main" style="min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0b1120;color:#f8fafc;padding:28px;text-align:center;font-family:Segoe UI,Arial,sans-serif;">' +
            '  <div style="max-width:520px;background:#111827;border:2px solid #facc15;border-radius:16px;padding:32px;box-shadow:0 12px 36px rgba(0,0,0,0.45);">' +
            '    <div style="font-size:44px;margin-bottom:10px;">🛡️</div>' +
            '    <h1 style="margin:0 0 10px 0;color:#fde047;font-size:26px;">MEDICHAIN Closed</h1>' +
            '    <p style="margin:0 0 16px 0;color:#e2e8f0;font-size:15px;line-height:1.6;">All MEDICHAIN sessions and voice services have been safely closed.</p>' +
            '    <p style="margin:0 0 22px 0;color:#cbd5e1;font-size:13.5px;line-height:1.5;">Browser security prevents closing a regular tab automatically. Press <strong>Ctrl + W</strong> or <strong>Alt + F4</strong> to close this window, or install MEDICHAIN as a standalone App for automatic window closing.</p>' +
            '    <a href="index.html" style="display:inline-block;padding:12px 22px;background:#facc15;color:#0b1120;border-radius:10px;font-weight:800;text-decoration:none;font-size:14px;">Reopen MEDICHAIN</a>' +
            '  </div>' +
            '</div>';
    }

    function performRemoteCloseCleanup() {
        stopAllSpeech();
        if (activeVoiceRec) {
            try { activeVoiceRec.abort(); } catch (e) { }
            activeVoiceRec = null;
            isVoiceCapturing = false;
        }
        attemptWindowCloseAll();
        setTimeout(function () {
            if (!window.closed) {
                renderClosedOverlayScreen();
            }
        }, 250);
    }

    (function initLifecycleChannel() {
        try {
            if (typeof BroadcastChannel !== "undefined") {
                var bc = new BroadcastChannel("medichain_lifecycle");
                bc.onmessage = function (ev) {
                    if (ev && ev.data && ev.data.type === "CLOSE_ALL") {
                        performRemoteCloseCleanup();
                    }
                };
                global._medichainLifecycleBC = bc;
            }
        } catch (e) { }
        window.addEventListener("storage", function (ev) {
            if (ev && ev.key === "medichain_close_signal" && ev.newValue) {
                performRemoteCloseCleanup();
            }
        });
    })();

    function broadcastCloseAllTabs() {
        try {
            if (global._medichainLifecycleBC) {
                global._medichainLifecycleBC.postMessage({ type: "CLOSE_ALL", ts: Date.now() });
            }
        } catch (e) { }
        try {
            localStorage.setItem("medichain_close_signal", String(Date.now()));
        } catch (e) { }
    }

    function executeCloseAppByVoice(shouldLogoutFirst) {
        playTone("nav");
        localStorage.removeItem("medichain_auth");
        sessionStorage.removeItem("medichain_auth");
        localStorage.removeItem("medichain_token");
        sessionStorage.removeItem("medichain_token");
        localStorage.removeItem("medichain_user");
        sessionStorage.removeItem("medichain_user");
        sessionStorage.removeItem("medichain_welcomed_once");
        broadcastCloseAllTabs();

        // Try immediate close inside voice command completion + fallback notice if in a standard tab
        speakText(shouldLogoutFirst ? "Logging out and closing MEDICHAIN." : "Closing everything in MEDICHAIN.", {
            onDone: function () {
                attemptWindowCloseAll();
                setTimeout(function () {
                    if (!window.closed) {
                        renderClosedOverlayScreen();
                        speakText("All MEDICHAIN sessions are closed. Because this is a regular browser tab, press Alt plus F4 or Control plus W to close this window.");
                    }
                }, 300);
            }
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
            var prefix = "You are in the AI Health Assistant. There are " + msgs.length + " assistant replies on screen. Press Spacebar anytime and speak your health question directly to chat, click the plus Add File button at the bottom left of the message box to attach a medicine photo or report, click the Microphone or Send button at the bottom right, or say Speak Out Loud. ";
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

        // 1. Stop / Silence command (works whether spoken alone or phrased naturally)
        var isMedicalStopQuestion = /\b(bleeding|cough|coughing|pain|vomiting|fever|diarrhea|sneezing|itching|smoking|drinking|medicine|pill|tablet|taking)\b/.test(lower);
        if (!isMedicalStopQuestion && (
            /^(stop(\s+(that|it|this|now|please|talking|speaking|reading|voice|guide|audio|sound))?|please\s+stop(\s+(talking|speaking|reading|voice|guide))?|quiet|silence|mute|cancel(\s+(speech|reading|voice))?|be\s+quiet|shut\s+up|hush|pause)$/.test(lower) ||
            /\b(stop\s+(talking|speaking|reading|voice|the\s+voice|this\s+voice|guide|the\s+guide|reading\s+out|out\s+loud))\b/.test(lower)
        )) {
            stopAllSpeech();
            playTone("nav");
            showA11yStatus("⏹️ Voice stopped. Press Spacebar anytime to speak.");
            speakText("Stopped.");
            return true;
        }

        // 1b. Voice Scroll Commands
        if (/^(scroll\s+down|page\s+down|go\s+down)$/.test(lower)) {
            window.scrollBy({ top: Math.round(window.innerHeight * 0.75), behavior: "smooth" });
            playTone("nav");
            return true;
        }
        if (/^(scroll\s+up|page\s+up|go\s+up)$/.test(lower)) {
            window.scrollBy({ top: -Math.round(window.innerHeight * 0.75), behavior: "smooth" });
            playTone("nav");
            return true;
        }
        if (/^(go\s+to\s+top|scroll\s+to\s+top|top\s+of\s+page)$/.test(lower)) {
            window.scrollTo({ top: 0, behavior: "smooth" });
            playTone("nav");
            return true;
        }
        if (/^(go\s+to\s+bottom|scroll\s+to\s+bottom|bottom\s+of\s+page)$/.test(lower)) {
            window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
            playTone("nav");
            return true;
        }

        // 2. Close / Exit App & Logout / Sign out (includes common SpeechRecognition variants for "MEDICHAIN")
        var closeStrictBrandRe = /(medichain|medi\s*chain|med\s*chain|medical\s*chain|mary\s*chain|my\s*chain|everything|the\s+app|this\s+app|web\s*app|this\s+tab|this\s+window|website)/;
        if (/\b(log\s*out|sign\s*out|logout|signout)\b/.test(lower) && /\b(close|exit|quit|shut\s*down|turn\s*off)\b/.test(lower)) {
            executeCloseAppByVoice(true);
            return true;
        }
        if (/^(?:please\s+)?(?:close|exit|quit|shut\s*down|turn\s*off)(?:\s+(?:the\s+|all\s+)?(?:medichain|medi\s*chain|med\s*chain|medical\s*chain|mary\s*chain|my\s*chain|medicine|medicin|everything|all|app|application|website|site|web\s*app|browser|window|tab|program))?$/.test(lower) ||
            new RegExp("\\b(close|exit|quit|shut\\s*down|turn\\s*off)\\s+(the\\s+|all\\s+)?" + closeStrictBrandRe.source + "\\b").test(lower)) {
            executeCloseAppByVoice(true);
            return true;
        }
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

        // 5. Screen Guide / "What is on this screen" / "What to click" / "Where to click" / "How to chat" / Page Summary
        if (/\b(what\s*(is|all\s*is|\'s)?\s*(on\s*(this\s*)?(screen|page|tab)|here|there|happening|going\s*on)|what\s+does\s+this\s+page\s+do|what\s+can\s+i\s+(do|click|say|ask)|what\s+to\s+(click|do|press)|where\s+(to|should\s+i)\s+(click|type|chat|speak|press)|how\s+(do\s+i|can\s+i|to)\s+(chat|talk|ask|type|speak|use(\s+the)?\s+(assistant|ai|chat)|send\s+a?\s*message)|tell\s+me\s+what\s*(all\s*)?(is\s+here|to\s+click|to\s+do)|explain\s+this\s+(page|screen)|guide\s+me|voice\s+guide|what\s+is\s+medichain)\b/.test(lower) ||
            /^(what can i do|read|read page|read summary|read screen|read report|read result|summary|status|repeat|read again|guide)$/.test(lower)) {
            playTone("nav");
            if (/\b(what\s*(is|all\s*is|\'s)?\s*(on\s*(this\s*)?(screen|page|tab)|here|there)|what\s+can\s+i\s+(click|do|ask)|what\s+to\s+(click|do|press)|where\s+(to|should\s+i)\s+(click|type|chat|speak|press)|how\s+(do\s+i|can\s+i|to)\s+(chat|talk|ask|type|speak|use|send)|tell\s+me\s+what|guide|buttons)\b/.test(lower)) {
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
        var navTarget = detectNavigationTarget(lower, options);
        if (navTarget) {
            var isAdminUser = getPortalRoleKey() === "admin";
            var isAdminTarget = navTarget.url.indexOf("admin") === 0 || navTarget.url.indexOf("dispatch") === 0 || navTarget.url.indexOf("resources") === 0;
            if (!isAdminUser && isAdminTarget) {
                playTone("error");
                var deniedMsg = navTarget.label + " is only available in the Hospital Admin Portal. Please sign in as Hospital Admin to access it.";
                speakText(deniedMsg);
                return { handled: true, message: "🔒 " + deniedMsg };
            }
            if (isAdminUser && !isAdminTarget) {
                if (navTarget.url.indexOf("emergency") === 0) {
                    navTarget = { url: "dispatch.html", label: "Emergency Dispatch" };
                } else if (navTarget.url.indexOf("dashboard") === 0) {
                    navTarget = { url: "admin.html", label: "Admin Dashboard" };
                } else {
                    playTone("error");
                    var adminNote = navTarget.label + " is inside the Patient Portal. You are currently in the Hospital Admin Portal.";
                    speakText(adminNote);
                    return { handled: true, message: "🔒 " + adminNote };
                }
            }
            if (navTarget.url.indexOf(currentKey) === 0 && !options.allowSamePageNotice) {
                playTone("nav");
                var samePageHint = "";
                if (currentKey === "reports") {
                    samePageHint = "Press Spacebar and say Click Choose File to open File Explorer, or say Click Analyze Report, or What is on this screen.";
                } else if (currentKey === "assistant") {
                    samePageHint = "Press Spacebar anytime and speak your health question directly to chat with the AI Health Assistant, or say Upload to attach a medicine photo or report, or click the text box at the bottom and press Enter or Send.";
                }
                speakText("You are already in the " + navTarget.label + " tab. " + samePageHint, {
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

    function handleEmergencyVoiceCommand(raw, lower) {
        // Let explicit cross-tab / utility / global status commands fall through to handleGlobalCommand
        var isExplicitGlobalNav =
            /\b(navigate(\s+me)?\s+to|go\s+(back\s+)?to|take\s+me\s+to|switch\s+to|open\s+(the\s+)?(dashboard|assistant|report|reports|hospital\s+resources|resources|admin))\b/.test(lower) ||
            /\b(dashboard|assistant|report\s+analysis|hospital\s+resources|admin\s+panel|log\s*out|logout|sign\s*out|where\s+am\s+i|what\s+is\s+happening|read\s+page|slower|faster|speed|zoom|contrast|standard\s+view|change\s+mode|help|commands)\b/.test(lower) ||
            /^(open\s+)?emergency(\s+coordination|\s+section|\s+tab|\s+page)?$/.test(lower);
        if (isExplicitGlobalNav) return false;

        var emgType = document.getElementById("emgType");
        var emgCustomWrap = document.getElementById("emgCustomTypeWrap");
        var emgCustom = document.getElementById("emgCustomType");
        var emgPriority = document.getElementById("emgPriority");
        var emgLoc = document.getElementById("emgLocation");
        var emgHosp = document.getElementById("emgHospital");

        // Case filter tabs
        if (typeof global.filterEmergencyView === "function") {
            if (/\b(all\s+cases|show\s+all)\b/.test(lower)) {
                global.filterEmergencyView("all");
                playTone("nav");
                speakText("Showing all emergency cases.");
                return true;
            }
            if (/\b(yet\s+to\s+dispatch|pending\s+cases)\b/.test(lower)) {
                global.filterEmergencyView("pending");
                playTone("nav");
                speakText("Showing yet to dispatch emergency cases.");
                return true;
            }
            if (/\b(ambulance\s+dispatched|dispatched\s+cases)\b/.test(lower)) {
                global.filterEmergencyView("dispatched");
                playTone("nav");
                speakText("Showing ambulance dispatched cases.");
                return true;
            }
            if (/\b(resolved\s+cases|closed\s+cases)\b/.test(lower)) {
                global.filterEmergencyView("resolved");
                playTone("nav");
                speakText("Showing resolved emergency cases.");
                return true;
            }
        }

        // Destination / Nearby Hospital explicit command
        if (/^(select|choose|pick|set|use)?\s*(the\s+)?(nearest|closest|first|second|third|fourth|fifth|\d+|destination)\s+hospital\b/i.test(lower) ||
            /^(destination(\s+hospital)?|hospital)\s*(is|to|:)?\s+/i.test(lower)) {
            var list = Array.isArray(global.nearbyHospitalsCache) ? global.nearbyHospitalsCache : [];
            if (list.length > 0 && typeof global.selectNearbyHospital === "function") {
                var hIdx = -1;
                if (/\b(nearest|closest|first|1st|one)\b/.test(lower)) hIdx = 0;
                else if (/\b(second|2nd|two)\b/.test(lower)) hIdx = 1;
                else if (/\b(third|3rd|three)\b/.test(lower)) hIdx = 2;
                else if (/\b(fourth|4th|four)\b/.test(lower)) hIdx = 3;
                else if (/\b(fifth|5th|five)\b/.test(lower)) hIdx = 4;
                else {
                    var numMatch = lower.match(/\b(\d+)\b/);
                    if (numMatch) {
                        var parsedH = parseInt(numMatch[1], 10) - 1;
                        if (parsedH >= 0 && parsedH < list.length) hIdx = parsedH;
                    }
                }
                if (hIdx === -1) {
                    var hospQuery = lower
                        .replace(/\b(select|choose|pick|set|use|destination|nearby|to|the|my|a|please|is)\b/g, " ")
                        .replace(/\s+/g, " ")
                        .trim();
                    var bestScore = 0;
                    var bestIdx = -1;
                    var tokens = hospQuery.split(/\s+/).filter(function (t) { return t && t !== "hospital" && t !== "hospitals"; });
                    for (var i = 0; i < list.length; i++) {
                        var hNameLower = (list[i].name || "").toLowerCase();
                        var score = 0;
                        if (hospQuery && hNameLower.indexOf(hospQuery) !== -1) score += 100;
                        for (var t = 0; t < tokens.length; t++) {
                            if (hNameLower.indexOf(tokens[t]) !== -1) score += 20 + tokens[t].length;
                        }
                        if (score > bestScore) {
                            bestScore = score;
                            bestIdx = i;
                        }
                    }
                    if (bestScore > 0) hIdx = bestIdx;
                }
                if (hIdx >= 0 && hIdx < list.length) {
                    global.selectNearbyHospital(hIdx, false);
                    playTone("success");
                    speakText("Destination hospital selected: " + list[hIdx].name + ".");
                    return true;
                }
            }
            if (emgHosp) {
                var typedHosp = raw
                    .replace(/^(select|choose|pick|set|destination(\s+hospital)?(\s+to|\s+is)?|hospital(\s+is|\s+to)?)\s*/i, "")
                    .trim() || raw;
                emgHosp.value = typedHosp;
                emgHosp.dispatchEvent(new Event("input", { bubbles: true }));
                playTone("success");
                speakText("Destination hospital set to " + typedHosp + ".");
                return true;
            }
        }

        // Parse full multi-slot sentence (Emergency Type + Incident Location + Priority + GPS + Submit)
        var working = raw
            .replace(/\b(tiger|trigger|trial)\s+(prior\w*)/gi, "triage $2")
            .trim();
        var spokenParts = [];

        function toTitleCaseLabel(str) {
            return (str || "")
                .split(/\s+/)
                .filter(Boolean)
                .map(function (w) {
                    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
                })
                .join(" ");
        }

        function formatShortEmergencyLabel(str) {
            var cleaned = (str || "").trim();
            // Strip any trailing cut-off priority / location / hospital phrases so only the emergency remains
            cleaned = cleaned
                .replace(/[,;]*\s*\b(?:(?:triage|tiger|trigger|trial)\s+prior\w*|triage|priority|incident\s+loc\w*|location|destination|hospital)\b[\s\S]*$/i, "")
                .trim();

            // Strip conversational wrappers repeatedly ("the emergency type has ...", "select emergency type as ...", etc.)
            for (var pass = 0; pass < 3; pass++) {
                cleaned = cleaned
                    .replace(/^(?:please\s+|kindly\s+)?(?:set|select|choose|pick|make|enter|fill|put|take|give|use|add)\s+/i, "")
                    .replace(/^(?:there\s+is|i\s+have|i\s+got|patient\s+has|someone\s+has|suffering\s+from)\s+/i, "")
                    .replace(/^(?:the|my|a|an)\s+/i, "")
                    .replace(/^(?:other\s+emergency(\s+type)?|other\s+type|others|other|emergency\s+type|emergency|type)\s*(?:is|as|has|was|to|:|-)?\s*/i, "")
                    .replace(/^(?:is|as|has|was|to|:|-)\s+/i, "")
                    .trim();
            }

            cleaned = cleaned
                .replace(/[\s,.;:!?-]+$/g, "")
                .replace(/\s+\b(?:and|or|with|at|near|in|is|as|has)$/i, "")
                .trim();

            return toTitleCaseLabel(cleaned);
        }

        // A. Submit intent (handles "submit the request", "submit request", "submit emergency request", "send the request", etc.)
        var wantsSubmit = false;
        var submitStandaloneRe = /^(?:please\s+)?(?:submit|send|log|confirm|place|raise|dispatch)(?:\s+(?:the|my|this))?(?:\s+emergency)?(?:\s+(?:request|form|case))?(?:\s+now|\s+please)?$/i;
        var submitTrailingRe = /(?:,|\band\b|\bthen\b)\s*(?:please\s+)?(?:submit|send|log|confirm|place|raise)(?:\s+(?:the|my|this))?(?:\s+emergency)?(?:\s+(?:request|form|case))?(?:\s+now|\s+please)?\s*$/i;
        if (submitStandaloneRe.test(working)) {
            wantsSubmit = true;
            working = "";
        } else if (submitTrailingRe.test(working)) {
            wantsSubmit = true;
            working = working.replace(submitTrailingRe, "").trim();
        }

        // B. GPS / Use Current Location intent
        var wantsGps = false;
        var gpsRe = /\b(use\s+(my\s+)?current\s+location|detect\s+(my\s+)?location|current\s+location|my\s+location|use\s+gps|gps|locate\s+me|find\s+nearby\s+hospitals?|nearby\s+hospitals?)\b/i;
        if (gpsRe.test(working)) {
            wantsGps = true;
            working = working.replace(gpsRe, " ").replace(/[,;]+/g, " ").replace(/\s+/g, " ").trim();
        }

        // C. Priority extraction (handles "triage priority high", "triage priority has critical", or trailing cut-off "triage prior...")
        var chosenPriority = "";
        var priExplicitRe = /(?:,|\band\b)?\s*\b(?:(?:triage\s+)?priority(?:\s+(?:is|as|has|to|of))?\s+(critical|immediate|high|urgent|medium|low)|(critical|high|medium|low)\s+priority|immediate|urgent)\b/i;
        var priMatch = working.match(priExplicitRe) || (/^(critical|high|medium|low)$/i.test(working.trim()) ? working.match(/^(critical|high|medium|low)$/i) : null);
        if (priMatch && emgPriority) {
            var pTxt = priMatch[0].toLowerCase();
            if (/critical|immediate/.test(pTxt)) chosenPriority = "Critical";
            else if (/high|urgent/.test(pTxt)) chosenPriority = "High";
            else if (/medium/.test(pTxt)) chosenPriority = "Medium";
            else if (/low/.test(pTxt)) chosenPriority = "Low";
            if (chosenPriority) {
                emgPriority.value = chosenPriority;
                if (typeof global.handlePriorityChange === "function") global.handlePriorityChange();
                working = working.replace(priMatch[0], " ").replace(/^\s*(?:,|and)\s*|\s*(?:,|and)\s*$/gi, "").replace(/\s+/g, " ").trim();
                spokenParts.push("Triage priority set to " + chosenPriority);
            }
        }
        // Strip incomplete cut-off priority keywords so they never pollute Emergency Type
        working = working.replace(/[,;]*\s*\b(?:triage\s+prior\w*|priority\s*(?:is|as|has|to)?)\s*$/i, "").trim();

        // D. Location extraction from combined sentence (e.g., "Road accident at Kadri Toll Gate" or "location as Bejai")
        var extractedLoc = "";
        var explicitLocMatch = working.match(/(?:,|\band\b)?\s*\b(?:incident\s+location|my\s+location|location|address|place)\s*(?:is|as|has|to|:|-)?\s+(.+)$/i);
        if (explicitLocMatch && explicitLocMatch[1]) {
            extractedLoc = explicitLocMatch[1].replace(/^(is|as|has|to|:|-)\s*/i, "").replace(/[\s,.;]+$/, "").trim();
            working = working.slice(0, explicitLocMatch.index).replace(/\s*(?:,|and)\s*$/i, "").trim();
        } else if (!wantsGps) {
            var prepMatch = working.match(/\b(?:at|near|in|around|beside|opposite|from)\s+([a-z0-9][a-z0-9\s,.\-]+)$/i);
            if (prepMatch && prepMatch[1]) {
                var candidate = prepMatch[1].trim();
                var nonLocationBodyWords = /^(chest|heart|breathing|breath|head|leg|arm|stomach|abdomen|back|throat|neck|hand|foot|eye|ear|pain|emergency|distress)$/i;
                if (!nonLocationBodyWords.test(candidate)) {
                    extractedLoc = candidate.replace(/[\s,.;]+$/, "").trim();
                    working = working.slice(0, prepMatch.index).replace(/\s*(?:,|and)\s*$/i, "").trim();
                }
            }
        }

        // E. Emergency Type selection from remaining emergency phrase
        var cleanedEmergencyPhrase = working.trim();
        var presetMap = [
            { re: /\b(road\s+accident|accident|car\s+crash|bike\s+crash|traffic\s+crash|crash|collision)\b/i, value: "Road Accident" },
            { re: /\b(cardiac(\s+arrest|\s+emergency)?|heart\s+attack|chest\s+pain|pain\s+in\s+chest|heart)\b/i, value: "Cardiac Emergency" },
            { re: /\b(respiratory(\s+distress)?|breathing|difficulty\s+(in\s+)?breathing|breathless|shortness\s+of\s+breath|asthma|breath)\b/i, value: "Respiratory Distress" },
            { re: /\b(stroke(\s+symptoms)?|paralysis|brain\s+stroke)\b/i, value: "Stroke Symptoms" },
            { re: /\b(trauma|fall|fracture|broken\s+bone)\b/i, value: "Trauma / Fall" },
            { re: /\b(general\s+acute(\s+emergency)?|general\s+emergency|acute\s+emergency)\b/i, value: "General Acute Emergency" }
        ];

        var matchedPreset = "";
        var explicitOtherPrefix = /\b(?:other(\s+emergency)?|others|emergency(\s+type)?\s+(?:is|as|has|to)|type\s+(?:is|as|has|to))\b/i.test(cleanedEmergencyPhrase);
        var explicitOtherOnly = /\b(?:other(\s+emergency)?|others)\b/i.test(cleanedEmergencyPhrase);
        if (cleanedEmergencyPhrase && !global._a11yAwaitingCustomEmergency && !explicitOtherOnly) {
            for (var p = 0; p < presetMap.length; p++) {
                if (presetMap[p].re.test(cleanedEmergencyPhrase)) {
                    matchedPreset = presetMap[p].value;
                    break;
                }
            }
        }

        var shortLabel = formatShortEmergencyLabel(cleanedEmergencyPhrase);
        var isOnlyOtherKeyword = /^(other|others|other\s+emergency|other\s+type|custom\s+emergency)$/i.test(cleanedEmergencyPhrase) || (!shortLabel && explicitOtherPrefix);

        var listenForCustomNext = false;
        if (matchedPreset && emgType) {
            emgType.value = matchedPreset;
            if (emgCustomWrap) emgCustomWrap.style.display = "none";
            if (emgCustom) { emgCustom.required = false; emgCustom.value = ""; }
            global._a11yAwaitingCustomEmergency = false;
            spokenParts.push("Emergency type selected: " + matchedPreset);
        } else if (isOnlyOtherKeyword) {
            if (emgType) emgType.value = "Other";
            if (emgCustomWrap) emgCustomWrap.style.display = "block";
            if (emgCustom) { emgCustom.required = true; emgCustom.value = ""; }
            global._a11yAwaitingCustomEmergency = true;
            spokenParts.push("Other emergency type selected");
            if (!extractedLoc && !wantsGps && !wantsSubmit) {
                listenForCustomNext = true;
            }
        } else if (shortLabel) {
            var shouldTreatAsCustomType =
                global._a11yAwaitingCustomEmergency ||
                explicitOtherPrefix ||
                (emgType && emgType.value === "Other" && (!emgCustom || !emgCustom.value.trim())) ||
                (emgType && !emgType.value && !extractedLoc && !wantsGps) ||
                Boolean(extractedLoc || wantsGps);

            if (shouldTreatAsCustomType && emgType && emgCustom) {
                emgType.value = "Other";
                if (emgCustomWrap) emgCustomWrap.style.display = "block";
                emgCustom.required = true;
                emgCustom.value = shortLabel;
                global._a11yAwaitingCustomEmergency = false;
                spokenParts.push("Emergency type selected as Other: " + shortLabel);
            } else if (!extractedLoc) {
                extractedLoc = cleanedEmergencyPhrase;
            }
        }

        // F. Apply Incident Location or GPS
        if (extractedLoc && emgLoc) {
            emgLoc.value = extractedLoc;
            emgLoc.dispatchEvent(new Event("change", { bubbles: true }));
            spokenParts.push("Incident location set to " + extractedLoc + ". Searching nearby hospitals");
        } else if (wantsGps) {
            global._a11yAwaitingCustomEmergency = false;
            var locBtn = document.getElementById("btnUseCurrentLocation");
            if (locBtn) locBtn.click();
            spokenParts.push("Detecting your current location and finding nearby hospitals");
        }

        // G. Apply Submit if requested
        if (wantsSubmit) {
            if (!emgType || !emgType.value) {
                playTone("error");
                speakText("Please speak your emergency type first, such as Road Accident or Cardiac Emergency, before submitting.");
                return true;
            }
            if (emgType.value === "Other" && (!emgCustom || !emgCustom.value.trim())) {
                global._a11yAwaitingCustomEmergency = true;
                playTone("error");
                speakText("Please speak your custom emergency type before submitting.", {
                    onDone: function () {
                        try { startSpacebarVoiceCommand(); } catch (e) { }
                    }
                });
                return true;
            }
            if (!emgLoc || !emgLoc.value.trim()) {
                playTone("error");
                speakText("Please say Use Current Location or speak your incident location before submitting.");
                return true;
            }
            var emgHospitalEl = document.getElementById("emgHospital");
            if (!emgHospitalEl || !emgHospitalEl.value.trim()) {
                playTone("error");
                speakText("Destination hospital is not filled yet. Please wait a moment for nearby hospitals or speak a hospital name.");
                return true;
            }
            var subBtn = document.getElementById("emgSubmitBtn");
            if (subBtn) {
                global._a11yEmergencyAutoSubmitArmed = false;
                global._a11yAwaitingHospitalForAutoSubmit = false;
                playTone("success");
                speakText("Submitting your emergency request to " + emgHospitalEl.value.trim() + " now.");
                subBtn.click();
                return true;
            }
        }

        if (spokenParts.length > 0) {
            playTone("success");
            var suffix = "";
            if (listenForCustomNext) {
                suffix = ". Speak your emergency now.";
            } else if (!extractedLoc && !wantsGps && emgLoc && !emgLoc.value.trim()) {
                suffix = ". Now say Use Current Location or speak your incident location.";
            } else {
                global._a11yEmergencyAutoSubmitArmed = true;
                if (extractedLoc || wantsGps) {
                    global._a11yAwaitingHospitalForAutoSubmit = true;
                }
            }
            speakText(spokenParts.join(". ") + suffix, listenForCustomNext ? {
                onDone: function () {
                    try { startSpacebarVoiceCommand(); } catch (e) { }
                }
            } : (!global._a11yAwaitingHospitalForAutoSubmit ? {
                onDone: function () {
                    tryAutoSubmitEmergencyIfComplete(false);
                }
            } : undefined));
            return true;
        }

        return false;
    }

    function tryAutoSubmitEmergencyIfComplete(fromHospitalLookup) {
        if (!isAccessibleMode() || getCurrentPageKey() !== "emergency") return false;
        if (fromHospitalLookup) {
            global._a11yAwaitingHospitalForAutoSubmit = false;
        }
        if (!global._a11yEmergencyAutoSubmitArmed || global._a11yAwaitingHospitalForAutoSubmit || global._a11yEmergencySubmitting) {
            return false;
        }

        var emgType = document.getElementById("emgType");
        var emgCustom = document.getElementById("emgCustomType");
        var emgPriority = document.getElementById("emgPriority");
        var emgLoc = document.getElementById("emgLocation");
        var emgHospital = document.getElementById("emgHospital");
        var subBtn = document.getElementById("emgSubmitBtn");

        var hasType = emgType && emgType.value && (emgType.value !== "Other" || (emgCustom && emgCustom.value.trim()));
        var hasPriority = emgPriority && emgPriority.value;
        var hasLocation = emgLoc && emgLoc.value.trim().length > 0;
        var hasHospital = emgHospital && emgHospital.value.trim().length > 0;

        if (!hasType || !hasPriority || !hasLocation || !hasHospital || !subBtn) {
            return false;
        }

        global._a11yEmergencyAutoSubmitArmed = false;
        global._a11yEmergencySubmitting = true;
        var hospName = emgHospital.value.trim();

        setTimeout(function () {
            try {
                playTone("success");
                speakText("All emergency details are filled. Submitting your emergency request to " + hospName + " now.");
                subBtn.click();
            } finally {
                setTimeout(function () { global._a11yEmergencySubmitting = false; }, 2500);
            }
        }, 650);
        return true;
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

        // Page-Specific Voice Actions on Emergency Coordination BEFORE generic nav matching
        if (currentKey === "emergency") {
            if (handleEmergencyVoiceCommand(raw, lower)) return;
        }

        // Page-Specific Voice Actions on Report Analysis BEFORE generic nav matching
        if (currentKey === "reports") {
            var isOtherTabNav = /\b(dashboard|home|assistant|emergency|ambulance|sos|hospital|resources|admin|log\s*out|logout|sign\s*out|close|exit|quit|where\s+am\s+i|what\s+is\s+happening|slower|faster|speed|zoom|contrast|standard)\b/.test(lower);
            var isReportSectionSelf = /\b(report\s+analysis(\s+(tab|page|section))?|reports?\s+(tab|page|section))\b/.test(lower);

            if (!isOtherTabNav && !isReportSectionSelf) {
                if (/\b(list|what|show|read)\s+(my\s+|all\s+)?reports?\b/.test(lower)) {
                    if (typeof global.listVoiceReports === "function") {
                        playTone("nav");
                        global.listVoiceReports();
                        return;
                    }
                }
                if (/\b(file\s*explorer|open\s+explorer|browse|upload(\s+a|\s+my)?\s*(report|file)?|choose\s+file|pick\s+file)\b/.test(lower)) {
                    if (typeof global.openReportsFileExplorer === "function") {
                        playTone("success");
                        global.openReportsFileExplorer(false, false);
                        return;
                    }
                }
                if (/\b(select|choose|pick|open|scan)\b/.test(lower) && !/^(analyze|analyse|check|submit|start)(\s+report)?$/.test(lower)) {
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

        // Universal voice click command ("click add report", "click analyze", etc.)
        if (/^(please\s+)?(click|press|tap|hit)\b/.test(lower) || /\b(add\s+report|compare\s+reports?|refresh\s+data|use\s+current\s+location|explore\s+assistant|view\s+resources|manage\s+emergency)\b/.test(lower)) {
            if (tryClickElementByVoice(raw)) {
                return;
            }
        }

        // Remaining Page-Specific Voice Actions
        if (currentKey === "reports") {
            if (/\b(upload|choose|select|pick|file|explorer)\b/.test(lower)) {
                if (typeof global.openReportsFileExplorer === "function") {
                    playTone("success");
                    global.openReportsFileExplorer(/\b(folder|directory)\b/.test(lower), false);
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
            if (/^(upload|scan|attach|camera|add file|choose file|scan medicine)$/.test(lower) || /\b(scan medicine|upload image|upload file|attach file|add file|choose file)\b/.test(lower)) {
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
                activeVoiceRec = null;
                var transcript = event.results && event.results[0] && event.results[0][0]
                    ? event.results[0][0].transcript
                    : "";
                routeSpokenCommand(transcript);
            };

            activeVoiceRec.onerror = function (err) {
                didGetError = true;
                isVoiceCapturing = false;
                activeVoiceRec = null;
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
                activeVoiceRec = null;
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

        var isAdminUser = getPortalRoleKey() === "admin";
        var menuLinksHtml = isAdminUser
            ? (
                '    <a href="admin.html" class="a11y-menu-link">⚙️ Admin Dashboard</a>' +
                '    <a href="dispatch.html" class="a11y-menu-link">🚑 Emergency Dispatch Queue</a>' +
                '    <a href="resources.html" class="a11y-menu-link">🏥 Hospital Beds &amp; ICU Resources</a>'
            )
            : (
                '    <a href="dashboard.html" class="a11y-menu-link">🏠 Dashboard Overview</a>' +
                '    <a href="assistant.html" class="a11y-menu-link">🩺 AI Health Assistant &amp; Medicine Scanner</a>' +
                '    <a href="emergency.html" class="a11y-menu-link">🚨 Emergency Coordination &amp; SOS</a>' +
                '    <a href="reports.html" class="a11y-menu-link">📄 Medical Report Analysis</a>'
            );

        overlay.innerHTML =
            '<div class="a11y-quick-menu-card">' +
            '  <h2>🧭 Quick Accessible Navigation</h2>' +
            '  <p>Use <strong>Tab / Arrow Keys</strong> to hear tabs and <strong>Enter</strong> to open, or press <strong>Escape</strong> to close.</p>' +
            '  <div class="a11y-quick-menu-list">' +
            menuLinksHtml +
            '    <button type="button" class="a11y-menu-link" onclick="MedichainA11y.closeApp()">🛡️ Close MEDICHAIN</button>' +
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

        // Keep Accessibility status region + visible compact Spacebar command guide bar
        if (!document.getElementById("a11yVoiceShortcutStrip")) {
            var topbarHeader = document.querySelector("header.topbar");
            if (topbarHeader && topbarHeader.parentNode) {
                var strip = document.createElement("div");
                strip.id = "a11yVoiceShortcutStrip";
                strip.setAttribute("role", "note");
                strip.style.cssText = "margin:-12px 0 18px 0;padding:10px 14px;border-radius:10px;background:#0f172a;border:1.5px solid #facc15;color:#f8fafc;font-size:12.5px;font-weight:600;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;";
                strip.innerHTML =
                    '<span>🎙️ <strong style="color:#fde047;">Press SPACEBAR:</strong> Switch tabs • Ask AI Assistant • Say <em>"Stop"</em> to pause • Say <em>"Close MEDICHAIN"</em> to exit</span>' +
                    '<button type="button" onclick="MedichainA11y.closeApp()" style="padding:5px 11px;border-radius:7px;border:1px solid #f87171;background:#7f1d1d;color:#ffffff;font-weight:700;font-size:12px;cursor:pointer;">🛡️ Close MEDICHAIN</button>';
                topbarHeader.parentNode.insertBefore(strip, topbarHeader.nextSibling);
            }
        }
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
                                if (isVoiceCapturing || !isAutoSpeakEnabled()) return;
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
                    if (el.id === "userInput") {
                        label = "Message input box to chat with AI Health Assistant. Type your health question and press Enter, or Tab away and press Spacebar to ask by voice.";
                    } else if (label) {
                        if (tag === "BUTTON") label += " button. Press Enter to click it, or press Spacebar after leaving the button to use voice commands.";
                        else if (tag === "A") label = "Link: " + label + ". Press Enter to open, or press Spacebar to use voice commands.";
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
            var isTextControl = (tag === "INPUT" && active.type !== "button" && active.type !== "submit" && active.type !== "file" && active.type !== "checkbox" && active.type !== "radio") ||
                tag === "TEXTAREA";
            var hasTypedText = isTextControl && Boolean(active.value && active.value.trim().length > 0);
            var isTyping = (isTextControl && hasTypedText) || tag === "SELECT";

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
                    global.openReportsFileExplorer(false, true);
                }
                return;
            }

            if (e.code === "Space" && !isTyping) {
                if (tag === "INPUT" && (active.type === "checkbox" || active.type === "radio")) {
                    return;
                }
                e.preventDefault();
                e.stopPropagation();
                if (e.repeat) return;
                startSpacebarVoiceCommand();
            }
        }, true);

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
        tryAutoSubmitEmergency: tryAutoSubmitEmergencyIfComplete,
        whereAmI: function () {
            playTone("nav");
            speakText(getCurrentTabMessage());
        },
        startVoice: startSpacebarVoiceCommand,
        readPage: readCurrentPageSummary,
        toggleQuickMenu: toggleQuickMenuOverlay,
        closeApp: function () {
            var menu = document.getElementById("a11yQuickMenuOverlay");
            if (menu) menu.remove();
            executeCloseAppByVoice(true);
        },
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
            localStorage.removeItem("medichain_autospeak");
            window.location.reload();
        }
    };

    global.MedichainA11y = api;

    function registerPwaServiceWorker() {
        if ("serviceWorker" in navigator) {
            navigator.serviceWorker.register("sw.js").catch(function () { });
        }
    }

    function initAccessibilityPackage() {
        registerPwaServiceWorker();
        applyVisualClasses();
        enhanceSemantics();
        injectAccessibilityToolbar();
        if (isAccessibleMode() && getCurrentPageKey() === "assistant") {
            var firstBotMsg = document.querySelector("#chatMessages .bot-message");
            if (firstBotMsg && !document.getElementById("a11yAssistantGuideNote")) {
                var guideNote = document.createElement("div");
                guideNote.id = "a11yAssistantGuideNote";
                guideNote.style.cssText = "margin-top:10px;padding:10px 12px;border-radius:8px;background:#fef9c3;border:1.5px solid #facc15;color:#1e293b;font-size:13px;font-weight:600;";
                guideNote.textContent = "🎙️ Voice Guide: Press SPACEBAR anytime and speak your health question to chat with the AI Assistant. You can also click the bottom-left '+' Add File button, Microphone, or Send at the bottom.";
                var speakContainer = firstBotMsg.querySelector(".speak-aloud-container");
                if (speakContainer) {
                    firstBotMsg.insertBefore(guideNote, speakContainer);
                } else {
                    firstBotMsg.appendChild(guideNote);
                }
            }
            setTimeout(function () {
                var chatInp = document.getElementById("userInput");
                if (chatInp && getActiveSpeechLang() === "en-IN") {
                    chatInp.placeholder = "Press SPACEBAR anywhere to speak & chat, or type your health question...";
                }
            }, 150);
        }
        attachAutoObservers();
        attachGlobalKeyboardShortcuts();
        handlePendingCrossTabVoiceQuery();

        var navTab = sessionStorage.getItem("medichain_navigated_tab");
        if (isAccessibleMode() && (isAutoSpeakEnabled() || navTab)) {
            var hasPending = !!localStorage.getItem("medichain_pending_voice_query");
            if (!hasPending) {
                setTimeout(function () {
                    if (!isVoiceCapturing) {
                        speakText(getPageGreeting(getCurrentPageKey()));
                    }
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
