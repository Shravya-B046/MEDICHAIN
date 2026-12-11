/**
 * MEDICHAIN Frontend Core Script
 * Fully integrated with the FastAPI Backend (http://127.0.0.1:8000)
 */

// ============================================================================
// SHARED API RESOLVER
// ============================================================================

function getApiClient() {
    if (typeof window !== "undefined") {
        if (window.medichainApi) return window.medichainApi;
        if (window.MedichainAPI) return window.MedichainAPI;
        if (window.api) return window.api;
        if (window.API) return window.API;
    }
    if (typeof medichainApi !== "undefined") return medichainApi;
    if (typeof api !== "undefined") return api;

    // Guaranteed fallback client pointing directly to backend
    var baseUrl = (typeof window !== "undefined" && window.location && window.location.hostname === "localhost")
        ? "http://localhost:8000"
        : "http://127.0.0.1:8000";

    var fallbackClient = {
        baseUrl: baseUrl,
        request: async function (endpoint, options) {
            options = options || {};
            var url = this.baseUrl + endpoint;
            var headers = Object.assign({ "Accept": "application/json" }, options.headers || {});
            if (options.body && !(options.body instanceof FormData)) {
                headers["Content-Type"] = "application/json";
                options.body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
            }
            var res = await fetch(url, {
                method: options.method || "GET",
                headers: headers,
                body: options.body
            });
            if (!res.ok) {
                var errText = "HTTP " + res.status + ": " + res.statusText;
                try {
                    var d = await res.json();
                    if (d && d.detail) errText = typeof d.detail === "string" ? d.detail : JSON.stringify(d.detail);
                } catch (_) { }
                throw new Error(errText);
            }
            return await res.json();
        },
        checkHealth: function () { return this.request("/api/health"); },
        sendChatMessage: function (message, context, history) {
            return this.request("/api/assistant/chat", { method: "POST", body: { message: message, context: context || null, history: history || [] } });
        },
        getResources: function () { return this.request("/api/resources"); },
        getResourceSummary: function () { return this.request("/api/resources/summary"); },
        getEmergencies: function (patientEmail) {
            var q = patientEmail ? ("?patient_email=" + encodeURIComponent(patientEmail)) : "";
            return this.request("/api/emergency" + q);
        },
        getEmergencySummary: function () { return this.request("/api/emergency/summary"); },
        createEmergency: function (data) { return this.request("/api/emergency", { method: "POST", body: data }); },
        updateEmergencyStatus: function (caseId, status, priority) {
            return this.request("/api/emergency/" + caseId + "/status", { method: "PATCH", body: { status: status, priority: priority || null } });
        },
        uploadReport: function (file) {
            var fd = new FormData();
            fd.append("file", file);
            return this.request("/api/reports/upload", { method: "POST", body: fd });
        },
        uploadAssistantFile: function (file, message, history, context, language) {
            var fd = new FormData();
            fd.append("file", file);
            if (message) fd.append("message", message);
            if (history) fd.append("history", typeof history === "string" ? history : JSON.stringify(history));
            if (context) fd.append("context", context);
            if (language) fd.append("language", language);
            return this.request("/api/assistant/upload", { method: "POST", body: fd });
        },
        getHospitals: function () { return this.request("/api/hospitals"); },
        createHospital: function (data) { return this.request("/api/hospitals", { method: "POST", body: data }); },
        deleteHospital: function (id) { return this.request("/api/hospitals/" + id, { method: "DELETE" }); }
    };

    if (typeof window !== "undefined") {
        window.medichainApi = fallbackClient;
    }
    return fallbackClient;
}


// ============================================================================
// MODULE 1: AI HEALTH ASSISTANT (assistant.html)
// ============================================================================

var chatHistory = [];

function clearChat() {
    if (typeof stopSpeaking === "function") stopSpeaking();
    chatHistory = [];
    var chatMessages = document.getElementById("chatMessages");
    if (!chatMessages) return;
    chatMessages.innerHTML = `
        <div class="message bot-message">
            <p><strong>Hello! 👋 Welcome back to MEDICHAIN Clinical AI.</strong></p>
            <p>I am your digital healthcare assistant, grounded in WHO, MedlinePlus, and clinical evidence. You can ask me:</p>
            <ul class="md-list">
                <li>General health, lifestyle & preventive care questions</li>
                <li>Symptom explanations and home precautions</li>
                <li>Detailed <strong>medicine information</strong> (uses, mechanism, side effects, interactions & food timing)</li>
            </ul>
            <p style="font-size: 12px; color: #64748b; margin-top: 6px;">How can I assist your health inquiry today?</p>
            <div class="speak-aloud-container">
                <button type="button" class="speak-aloud-btn" onclick="toggleSpeech(this)"
                    data-speech-text="Hello! Welcome back to MEDICHAIN Clinical AI. I am your digital healthcare assistant, grounded in WHO, MedlinePlus, and clinical evidence. You can ask me general health, lifestyle, and preventive care questions, symptom explanations, and detailed medicine information. How can I assist your health inquiry today?"
                    title="Listen to this answer (Text to Speech)" aria-label="Speak out loud">
                    <span>🔊</span> <span>Speak Out Loud</span>
                </button>
            </div>
        </div>
    `;
}

function renderMedicalMarkdown(text) {
    if (!text) return "";

    // 1. Basic HTML entity escape for XSS protection
    var escaped = text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");

    // 2. Format headers
    escaped = escaped.replace(/^### (.*$)/gim, '<h4 class="md-h4">$1</h4>');
    escaped = escaped.replace(/^## (.*$)/gim, '<h3 class="md-h3">$1</h3>');
    escaped = escaped.replace(/^# (.*$)/gim, '<h2 class="md-h2">$1</h2>');

    // 3. Format bold and italic text
    escaped = escaped.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/\*(.*?)\*/g, '<em>$1</em>');

    // 4. Format markdown links: [label](url)
    escaped = escaped.replace(/\[(.*?)\]\((https?:\/\/.*?)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" class="md-link">$1 ↗</a>');

    // 5. Format callouts / notes: > [!NOTE] or > quote
    escaped = escaped.replace(/^&gt; \[\!NOTE\]\s*\n&gt; (.*$)/gim, '<div class="md-callout"><strong>Clinical Clarification:</strong> $1</div>');
    escaped = escaped.replace(/^&gt; (.*$)/gim, '<blockquote class="md-quote">$1</blockquote>');

    // 6. Format lists & paragraphs cleanly
    var lines = escaped.split("\n");
    var inList = false;
    var output = [];

    for (var i = 0; i < lines.length; i++) {
        var rawLine = lines[i].trim();
        if (rawLine.startsWith("- ") || rawLine.startsWith("* ")) {
            if (!inList) {
                output.push('<ul class="md-list">');
                inList = true;
            }
            output.push('<li>' + rawLine.substring(2) + '</li>');
        } else {
            if (inList) {
                output.push('</ul>');
                inList = false;
            }
            if (rawLine.length > 0) {
                if (rawLine.startsWith("<h2") || rawLine.startsWith("<h3") || rawLine.startsWith("<h4") || rawLine.startsWith("<div") || rawLine.startsWith("<blockquote")) {
                    output.push(rawLine);
                } else if (rawLine === "---") {
                    output.push('<hr class="md-divider">');
                } else {
                    output.push('<p class="md-p">' + rawLine + '</p>');
                }
            }
        }
    }
    if (inList) {
        output.push('</ul>');
    }

    return output.join("\n");
}

async function checkAssistantOnlineStatus() {
    var statusEl = document.getElementById("assistantStatusText");
    if (!statusEl) return;

    try {
        var client = getApiClient();
        var health = await client.checkHealth();
        var dbLabel = health.database || "operational";
        var aiLabel = health.gemini_ai_configured ? "Gemini 3.1 Live" : "Medical Engine";
        statusEl.innerHTML = `● Online <span style="font-size: 11px; opacity: 0.85;">(${escapeHtml(aiLabel)} | ${escapeHtml(dbLabel)})</span>`;
        statusEl.style.color = "#15803d";
    } catch (e) {
        statusEl.innerHTML = `● Backend Offline <span style="font-size: 11px;">(Check server)</span>`;
        statusEl.style.color = "#b91c1c";
    }
}

async function sendMessage() {
    var input = document.getElementById("userInput");
    var chatMessages = document.getElementById("chatMessages");

    if (!input || !chatMessages) return;

    var question = input.value.trim();
    if (question === "") return;

    // Display user message bubble
    var userMessage = document.createElement("div");
    userMessage.className = "message user-message";
    userMessage.textContent = question;
    chatMessages.appendChild(userMessage);

    input.value = "";
    chatMessages.scrollTop = chatMessages.scrollHeight;

    if (window.MedichainA11y && typeof window.MedichainA11y.handleGlobalCommand === "function") {
        var cmdResult = window.MedichainA11y.handleGlobalCommand(question, { allowSamePageNotice: false });
        if (cmdResult) {
            var replyText = (typeof cmdResult === "object" && cmdResult.message) ? cmdResult.message : "✓ Command executed.";
            var cmdBot = document.createElement("div");
            cmdBot.className = "message bot-message";
            cmdBot.innerHTML = '<p><strong>' + escapeHtml(replyText) + '</strong></p>';
            chatMessages.appendChild(cmdBot);
            chatMessages.scrollTop = chatMessages.scrollHeight;
            return;
        }
    }

    // Display temporary typing indicator
    var typingMessage = document.createElement("div");
    typingMessage.className = "message bot-message chat-typing";
    typingMessage.id = "typingIndicator";
    typingMessage.innerHTML = '<span class="spinner"></span> Consulting MEDICHAIN clinical AI engine...';
    chatMessages.appendChild(typingMessage);
    chatMessages.scrollTop = chatMessages.scrollHeight;

    // Call real FastAPI backend with conversation history & multilingual support
    try {
        var client = getApiClient();
        var currentLang = (typeof currentLanguage !== "undefined" ? currentLanguage : (localStorage.getItem("medichain_lang") || "en"));
        var data = await client.sendChatMessage(question, null, chatHistory, currentLang);

        // Remove typing indicator
        if (typingMessage.parentNode) {
            typingMessage.parentNode.removeChild(typingMessage);
        }

        // Save turns into conversation history
        chatHistory.push({ role: "user", content: question });
        if (data.reply) {
            chatHistory.push({ role: "assistant", content: data.reply });
        }
        if (chatHistory.length > 12) {
            chatHistory = chatHistory.slice(-12);
        }

        // Display bot response bubble
        var botMessage = document.createElement("div");
        botMessage.className = "message bot-message";

        // Emergency banner
        if (data.is_emergency) {
            var emergencyBanner = document.createElement("div");
            emergencyBanner.className = "emergency-alert-card";
            emergencyBanner.innerHTML = `
                <strong>🚨 Critical Emergency Alert</strong>
                <span>Potential acute medical emergency detected. Immediate professional care is required.</span>
                <div style="margin-top: 8px;">
                    <a href="emergency.html" style="display: inline-block; background: #dc2626; color: white; padding: 6px 12px; border-radius: 4px; text-decoration: none; font-weight: bold; font-size: 12px;">Go to Emergency Coordination ➔</a>
                </div>
            `;
            botMessage.appendChild(emergencyBanner);
        }

        // Formatted Markdown Content
        var contentWrapper = document.createElement("div");
        contentWrapper.innerHTML = renderMedicalMarkdown(data.reply || "No response received from clinical engine.");
        botMessage.appendChild(contentWrapper);

        // Source badge & verified references
        var badge = document.createElement("span");
        if (data.source === "gemini_api") {
            badge.className = "api-badge live";
            badge.textContent = "🤖 Powered by Gemini AI (Model 3.1 Flash-Lite)";
        } else if (data.source === "verified_medical_kb") {
            badge.className = "api-badge live";
            badge.textContent = "📚 Verified Medical Knowledge Base";
        } else {
            badge.className = "api-badge ai";
            badge.textContent = "🩺 Clinical Engine (Educational)";
        }
        botMessage.appendChild(badge);

        // Sources pills
        if (data.verified_sources && data.verified_sources.length > 0) {
            var sourceContainer = document.createElement("div");
            sourceContainer.className = "source-pill-container";
            sourceContainer.innerHTML = '<span style="font-size: 11px; color: #64748b; font-weight: 600;">References:</span>';
            data.verified_sources.forEach(function (src) {
                var pill = document.createElement("span");
                pill.className = "source-pill";
                pill.textContent = src;
                sourceContainer.appendChild(pill);
            });
            botMessage.appendChild(sourceContainer);
        }

        if (data.disclaimer) {
            var disc = document.createElement("p");
            disc.style.fontSize = "11px";
            disc.style.color = "#64748b";
            disc.style.marginTop = "8px";
            disc.style.borderTop = "1px solid #f1f5f9";
            disc.style.paddingTop = "6px";
            disc.textContent = "⚠️ " + data.disclaimer;
            botMessage.appendChild(disc);
        }

        // Append Speak Out Loud accessibility button right at the end of the answer
        var speakContainer = document.createElement("div");
        speakContainer.className = "speak-aloud-container";

        var speakBtn = document.createElement("button");
        speakBtn.type = "button";
        speakBtn.className = "speak-aloud-btn";
        speakBtn.setAttribute("aria-label", "Speak out loud - Text to Speech for accessibility");
        speakBtn.setAttribute("title", "Listen to this answer (Text to Speech)");
        speakBtn.innerHTML = `<span>🔊</span> <span>Speak Out Loud</span>`;
        speakBtn.dataset.speechText = cleanTextForSpeech(data.reply || "");
        speakBtn.onclick = function () {
            toggleSpeech(speakBtn);
        };

        speakContainer.appendChild(speakBtn);
        botMessage.appendChild(speakContainer);

        chatMessages.appendChild(botMessage);
    } catch (error) {
        if (typingMessage.parentNode) {
            typingMessage.parentNode.removeChild(typingMessage);
        }

        var errorMessage = document.createElement("div");
        errorMessage.className = "message bot-message";
        errorMessage.innerHTML = `
            <p style="color: #b91c1c;"><strong>⚠️ Connection Notice:</strong> Unable to reach the clinical assistant service (${escapeHtml(error.message)}).</p>
            <p style="font-size: 13px; margin-top: 6px; color: #64748b;">Please verify that the backend is active.</p>
        `;
        chatMessages.appendChild(errorMessage);
    }

    chatMessages.scrollTop = chatMessages.scrollHeight;
}

function askQuestion(question) {
    var input = document.getElementById("userInput");
    if (!input) return;
    input.value = question;
    sendMessage();
}

// ============================================================================
// TEXT-TO-SPEECH (SPEAK OUT LOUD) ACCESSIBILITY ENGINE
// ============================================================================
var currentSpeechUtterance = null;
var activeSpeakingBtn = null;

function cleanTextForSpeech(raw) {
    if (!raw) return "";
    var text = raw;
    text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    text = text.replace(/#{1,6}\s+/g, "");
    text = text.replace(/\*\*(.*?)\*\*/g, "$1");
    text = text.replace(/\*(.*?)\*/g, "$1");
    text = text.replace(/__(.*?)__/g, "$1");
    text = text.replace(/_(.*?)_/g, "$1");
    text = text.replace(/`{1,3}[^`]*`{1,3}/g, "");
    text = text.replace(/^\s*[-*+]\s+/gm, "");
    text = text.replace(/^\s*\d+\.\s+/gm, "");
    text = text.replace(/^-{3,}|^\*{3,}|^_{3,}/gm, "");
    text = text.replace(/<[^>]*>/g, " ");
    // Strip emojis and high surrogates that crash or mute Windows SAPI voices
    text = text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, "");
    text = text.replace(/[\u2600-\u27BF\uE000-\uF8FF]/g, "");
    text = text.replace(/\s+/g, " ").trim();
    return text;
}

function getBestVoice(targetLang) {
    if (!("speechSynthesis" in window)) return null;
    var voices = window.speechSynthesis.getVoices();
    if (!voices || !voices.length) return null;

    var langLower = (targetLang || "en-IN").toLowerCase();
    var preferredOrder = ["neerja", "prabhat", "google english (india)", "google india", "heera", "ravi", "veena", "rishi", "india", "indian"];

    var prefix = langLower.split("-")[0];
    if (prefix !== "en") {
        var exactRegional = voices.find(function (v) { return v.lang && v.lang.toLowerCase() === langLower; });
        if (exactRegional) return exactRegional;
        var prefixMatch = voices.find(function (v) { return v.lang && v.lang.toLowerCase().startsWith(prefix); });
        if (prefixMatch) return prefixMatch;
    }

    for (var i = 0; i < preferredOrder.length; i++) {
        var key = preferredOrder[i];
        var preferredMatch = voices.find(function (v) { return (v.name || "").toLowerCase().indexOf(key) !== -1; });
        if (preferredMatch) return preferredMatch;
    }

    var exactIn = voices.find(function (v) {
        var vl = (v.lang || "").toLowerCase();
        return vl === "en-in" || vl === "en_in";
    });
    if (exactIn) return exactIn;

    var gbVoice = voices.find(function (v) { return v.lang && v.lang.toLowerCase() === "en-gb"; });
    if (gbVoice) return gbVoice;

    var enVoice = voices.find(function (v) { return v.lang && v.lang.toLowerCase().startsWith("en"); });
    if (enVoice) return enVoice;

    return voices[0] || null;
}

if ("speechSynthesis" in window) {
    window.speechSynthesis.onvoiceschanged = function () {
        try { window.speechSynthesis.getVoices(); } catch (e) { }
    };
    try { window.speechSynthesis.getVoices(); } catch (e) { }
}

function playAudioChime() {
    try {
        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        var ctx = new AudioCtx();
        if (ctx.state === "suspended") {
            ctx.resume();
        }
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(587.33, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
        gain.gain.setValueAtTime(0.3, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.25);
    } catch (e) {
        console.warn("Chime notice:", e);
    }
}

function stopSpeaking() {
    if ("speechSynthesis" in window) {
        try { window.speechSynthesis.cancel(); } catch (e) { }
    }
    if (activeSpeakingBtn) {
        activeSpeakingBtn.classList.remove("speaking");
        activeSpeakingBtn.innerHTML = "<span>🔊</span> <span>Speak Out Loud</span>";
        activeSpeakingBtn.setAttribute("title", "Listen to this answer (Text to Speech)");
        activeSpeakingBtn = null;
    }
    currentSpeechUtterance = null;
    window._activeSpeechUtterance = null;
}

function toggleSpeech(btn) {
    if (!("speechSynthesis" in window)) {
        alert("Text-to-speech is not supported in this browser. Please try Google Chrome, Microsoft Edge, or Safari.");
        return;
    }

    playAudioChime();

    if (activeSpeakingBtn === btn && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        stopSpeaking();
        return;
    }

    stopSpeaking();

    if (window.speechSynthesis.paused) {
        try { window.speechSynthesis.resume(); } catch (e) { }
    }

    var textToSpeak = btn.dataset.speechText;
    if (!textToSpeak) {
        var parentMsg = btn.closest(".bot-message");
        if (parentMsg) {
            var clone = parentMsg.cloneNode(true);
            var containers = clone.querySelectorAll(".speak-aloud-container, .api-badge, .source-pill-container");
            containers.forEach(function (el) { el.remove(); });
            textToSpeak = cleanTextForSpeech(clone.innerText || clone.textContent);
        }
    }

    if (!textToSpeak) return;

    var bestVoice = getBestVoice("en-IN");

    var utterance = new SpeechSynthesisUtterance(textToSpeak);
    utterance.volume = 1.0;
    utterance.rate = 0.83;
    utterance.pitch = 1.0;

    if (bestVoice) {
        utterance.voice = bestVoice;
        utterance.lang = bestVoice.lang;
    } else {
        utterance.lang = "en-IN";
    }

    activeSpeakingBtn = btn;
    btn.classList.add("speaking");
    btn.innerHTML = "<span>⏹️</span> <span>Stop Speaking</span>";
    btn.setAttribute("title", "Speaking out loud... Click to stop");

    utterance.onend = function () {
        stopSpeaking();
    };

    utterance.onerror = function (err) {
        console.warn("Speech synthesis notice:", err);
        if (err && (err.error === "canceled" || err.error === "interrupted")) {
            return;
        }
        stopSpeaking();
    };

    currentSpeechUtterance = utterance;
    window._activeSpeechUtterance = utterance;

    try {
        window.speechSynthesis.speak(utterance);
        if (window.speechSynthesis.paused) {
            window.speechSynthesis.resume();
        }
    } catch (e) {
        console.error("speechSynthesis.speak error:", e);
        stopSpeaking();
    }
}

// ============================================================================
// VOICE INPUT (SPEECH-TO-TEXT) FOR AI HEALTH ASSISTANT
// ============================================================================

var recognitionInstance = null;
var isListening = false;

function initVoiceRecognition() {
    var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        return null;
    }

    var recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-IN";

    recognition.onstart = function () {
        isListening = true;
        updateVoiceUI(true);
    };

    recognition.onresult = function (event) {
        var input = document.getElementById("userInput");
        if (!input) return;

        var transcript = "";
        for (var i = 0; i < event.results.length; i++) {
            transcript += event.results[i][0].transcript;
        }

        if (transcript.trim()) {
            input.value = transcript;
            input.focus();
        }
    };

    recognition.onerror = function (event) {
        console.warn("Speech recognition notice:", event.error);
        if (event.error === "no-speech") {
            return;
        }
        if (event.error === "not-allowed") {
            alert("Microphone permission was denied. Please click the lock 🔒 / tune icon next to localhost in the URL bar and set Microphone to Allow.");
        }
        isListening = false;
        updateVoiceUI(false);
    };

    recognition.onend = function () {
        isListening = false;
        updateVoiceUI(false);
        var input = document.getElementById("userInput");
        if (input && input.value.trim().length > 0) {
            input.focus();
        }
    };

    return recognition;
}

function toggleVoiceInput() {
    var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        alert("Speech recognition is not supported in this browser. Please use Google Chrome, Microsoft Edge, or Safari.");
        return;
    }

    if (isListening && recognitionInstance) {
        try {
            recognitionInstance.stop();
        } catch (e) { }
        return;
    }

    if (!recognitionInstance) {
        recognitionInstance = initVoiceRecognition();
    }

    if (recognitionInstance) {
        try {
            recognitionInstance.start();
        } catch (e) {
            try { recognitionInstance.stop(); } catch (err) { }
            recognitionInstance = initVoiceRecognition();
            if (recognitionInstance) {
                setTimeout(function () {
                    try { recognitionInstance.start(); } catch (err) { }
                }, 200);
            }
        }
    }
}

function updateVoiceUI(listening) {
    var micBtn = document.getElementById("micBtn");
    var input = document.getElementById("userInput");
    var voiceStatus = document.getElementById("voiceStatusPill");

    if (micBtn) {
        if (listening) {
            micBtn.classList.add("listening");
            micBtn.title = "Listening to your symptoms... Click to stop";
            micBtn.setAttribute("aria-label", "Listening... Click to stop");
        } else {
            micBtn.classList.remove("listening");
            micBtn.title = "Speak your symptoms (Voice Input)";
            micBtn.setAttribute("aria-label", "Speak your symptoms");
        }
    }

    if (input) {
        if (listening) {
            if (!input.dataset.originalPlaceholder) {
                input.dataset.originalPlaceholder = input.placeholder;
            }
            input.placeholder = "🎙️ Listening to your symptoms... speak clearly";
        } else {
            if (input.dataset.originalPlaceholder) {
                input.placeholder = input.dataset.originalPlaceholder;
            }
        }
    }

    if (voiceStatus) {
        voiceStatus.style.display = listening ? "flex" : "none";
    }
}

if (typeof window !== "undefined") {
    window.sendMessage = sendMessage;
    window.askQuestion = askQuestion;
    window.clearChat = clearChat;
    window.toggleVoiceInput = toggleVoiceInput;
}


// ============================================================================
// MODULE 2: HOSPITAL RESOURCE DASHBOARD (resources.html)
// ============================================================================

var cachedResources = [];

async function loadResourceDashboard() {
    var tableBody = document.getElementById("resourceTableBody");
    if (!tableBody) return; // Not on resources page

    try {
        var client = getApiClient();
        var results = await Promise.all([
            client.getResourceSummary(),
            client.getResources()
        ]);
        var summary = results[0];
        var resources = results[1];
        cachedResources = resources || [];

        // 1. Update Resource Stat Cards
        var resTotalBeds = document.getElementById("resTotalBeds");
        var resAvailableBeds = document.getElementById("resAvailableBeds");
        var resOccupiedBeds = document.getElementById("resOccupiedBeds");
        var resIcuBeds = document.getElementById("resIcuBeds");
        var resDoctors = document.getElementById("resDoctors");
        var resAmbulances = document.getElementById("resAmbulances");

        if (resTotalBeds) resTotalBeds.textContent = summary.total_beds;
        if (resAvailableBeds) resAvailableBeds.textContent = summary.available_beds;
        if (resOccupiedBeds) resOccupiedBeds.textContent = summary.occupied_beds;
        if (resIcuBeds) resIcuBeds.textContent = summary.icu_beds;
        if (resDoctors) resDoctors.textContent = summary.doctors_on_duty;
        if (resAmbulances) resAmbulances.textContent = summary.available_ambulances < 10
            ? "0" + summary.available_ambulances
            : summary.available_ambulances;

        // 2. Render Resource Table
        renderResourceRows(cachedResources);
    } catch (err) {
        console.warn("[Resource Dashboard] Error fetching live backend resources:", err);
        tableBody.innerHTML = `
            <tr>
                <td colspan="5" style="text-align: center; color: #b91c1c; padding: 20px;">
                    ⚠️ Error loading live resource metrics (${escapeHtml(err.message)}). Ensure backend is running.
                </td>
            </tr>
        `;
    }
}

function filterResources() {
    var searchInput = document.getElementById("resourceSearchInput");
    var categoryFilter = document.getElementById("resourceCategoryFilter");

    var query = (searchInput ? searchInput.value : "").trim().toLowerCase();
    var category = categoryFilter ? categoryFilter.value : "all";

    var filtered = cachedResources.filter(function (item) {
        var name = (item.resource_type || "").toLowerCase();

        // Category filter check
        if (category === "beds" && !name.includes("bed")) return false;
        if (category === "staff" && (!name.includes("doctor") && !name.includes("ambulance"))) return false;
        if (category === "equipment" && (!name.includes("ventilator") && !name.includes("cylinder") && !name.includes("oxygen"))) return false;
        if (category === "medicine" && (!name.includes("antibiotic") && !name.includes("saline") && !name.includes("fluid"))) return false;

        // Query check
        if (query && !name.includes(query)) return false;

        return true;
    });

    renderResourceRows(filtered);
}

function renderResourceRows(items) {
    var tableBody = document.getElementById("resourceTableBody");
    if (!tableBody) return;

    if (!Array.isArray(items) || items.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="5" style="text-align: center; color: #64748b; padding: 20px;">
                    No resources matching filter criteria.
                </td>
            </tr>
        `;
        return;
    }

    tableBody.innerHTML = "";
    items.forEach(function (res) {
        var tr = document.createElement("tr");

        var statusClass = "available";
        var st = (res.status || "").toLowerCase();
        if (st.includes("warn") || st.includes("low")) statusClass = "warning";
        else if (st.includes("occup") || st.includes("critical") || st.includes("full")) statusClass = "occupied";

        tr.innerHTML = `
            <td><strong>${escapeHtml(res.resource_type)}</strong></td>
            <td>${res.total}</td>
            <td><strong style="color: #15803d;">${res.available}</strong></td>
            <td>${res.occupied}</td>
            <td><span class="status ${statusClass}">${escapeHtml(res.status || "Available")}</span></td>
        `;
        tableBody.appendChild(tr);
    });
}


// ============================================================================
// MODULE 3: EMERGENCY COORDINATION (emergency.html)
// ============================================================================

var cachedEmergencies = (function () {
    try {
        var stored = localStorage.getItem("medichain_emergencies");
        if (stored) {
            var parsed = JSON.parse(stored);
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
    } catch (_) { }

    return [
        { case_id: "EMG001", emergency_type: "Road Accident", location: "Mangaluru", hospital_name: "City Hospital", priority: "Critical", status: "Ambulance Sent" },
        { case_id: "EMG002", emergency_type: "Cardiac Emergency", location: "Bantwal", hospital_name: "General Hospital", priority: "Critical", status: "Ambulance Sent" },
        { case_id: "EMG003", emergency_type: "Medical Emergency", location: "Udupi", hospital_name: "District Hospital", priority: "Medium", status: "Resolved" },
        { case_id: "EMG004", emergency_type: "Accident", location: "Surathkal", hospital_name: "City Hospital", priority: "High", status: "In Progress" },
        { case_id: "EMG005", emergency_type: "Trauma / Fall", location: "Mangaluru", hospital_name: "Jyothi Hospital", priority: "Medium", status: "In Progress" }
    ];
})();

function saveEmergenciesToStorage(list) {
    try {
        localStorage.setItem("medichain_emergencies", JSON.stringify(list));
    } catch (_) { }
}

function filterEmergencyView(view) {
    var tabs = ["all", "pending", "dispatched", "resolved"];
    tabs.forEach(function (t) {
        var btn = document.getElementById("tabBtn" + t.charAt(0).toUpperCase() + t.slice(1));
        if (btn) {
            if (t === view) {
                btn.classList.add("active");
            } else {
                btn.classList.remove("active");
            }
        }
    });

    var secPending = document.getElementById("sectionPending");
    var secDispatched = document.getElementById("sectionDispatched");
    var secResolved = document.getElementById("sectionResolved");

    if (secPending) secPending.style.display = (view === "all" || view === "pending") ? "block" : "none";
    if (secDispatched) secDispatched.style.display = (view === "all" || view === "dispatched") ? "block" : "none";
    if (secResolved) secResolved.style.display = (view === "all" || view === "resolved") ? "block" : "none";
}

function renderEmergencyRows(cases, type, highlightedCaseId) {
    if (!Array.isArray(cases) || cases.length === 0) {
        var emptyText = "No cases in this category.";
        if (type === "pending") emptyText = "No pending emergencies awaiting dispatch.";
        else if (type === "dispatched") emptyText = "No ambulances currently dispatched.";
        else if (type === "resolved") emptyText = "No resolved cases logged.";
        return `<tr><td colspan="7" class="empty-case-msg">${emptyText}</td></tr>`;
    }

    return cases.map(function (c) {
        var p = (c.priority || "").toLowerCase();
        var priorityClass = "available";
        if (p === "critical") priorityClass = "occupied";
        else if (p === "high") priorityClass = "warning";

        var s = (c.status || "").toLowerCase();
        var statusClass = "warning";
        if (s === "resolved" || s === "closed" || s === "completed") statusClass = "available";
        else if (s === "ambulance sent" || s === "dispatched") statusClass = "warning";

        var actionHtml = "";
        if (type === "pending") {
            actionHtml = `<button class="emg-btn-dispatch" onclick="updateCaseStatus('${escapeHtml(c.case_id)}', 'Ambulance Sent')">Dispatch 🚑</button>`;
        } else if (type === "dispatched") {
            actionHtml = `<button class="emg-btn-resolve" onclick="updateCaseStatus('${escapeHtml(c.case_id)}', 'Resolved')">Resolve ✓</button>`;
        } else {
            actionHtml = `<span class="badge-status-closed">Closed ✓</span>`;
        }

        var isHighlighted = highlightedCaseId && c.case_id === highlightedCaseId;
        var rowClass = isHighlighted ? ' class="newly-added-case"' : "";

        var emailSubHtml = c.patient_email
            ? `<div style="font-size: 11px; color: #64748b; font-weight: 500; margin-top: 2px;">${escapeHtml(c.patient_email)}</div>`
            : "";

        return `
            <tr${rowClass} id="row-${escapeHtml(c.case_id)}">
                <td><strong>${escapeHtml(c.case_id)}</strong>${emailSubHtml}</td>
                <td>${escapeHtml(c.emergency_type)}</td>
                <td>${escapeHtml(c.location)}</td>
                <td>${escapeHtml(c.hospital_name)}</td>
                <td><span class="status ${priorityClass}">${escapeHtml(c.priority)}</span></td>
                <td><span class="status ${statusClass}">${escapeHtml(c.status)}</span></td>
                <td>${actionHtml}</td>
            </tr>
        `;
    }).join("");
}

function getCurrentUserEmail() {
    var user = getAuthUser();
    if (!user || !user.email) return "";
    return String(user.email).trim().toLowerCase();
}

function getSubmittedPatientCaseIds(email) {
    var userEmail = (email || getCurrentUserEmail() || "").trim().toLowerCase();
    if (!userEmail) return [];
    try {
        var raw = localStorage.getItem("medichain_my_case_ids:" + userEmail);
        var arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
    } catch (_) {
        return [];
    }
}

function addSubmittedPatientCaseId(caseId, email) {
    var userEmail = (email || getCurrentUserEmail() || "").trim().toLowerCase();
    if (!caseId || !userEmail) return;
    try {
        var ids = getSubmittedPatientCaseIds(userEmail);
        if (ids.indexOf(caseId) === -1) {
            ids.unshift(caseId);
            localStorage.setItem("medichain_my_case_ids:" + userEmail, JSON.stringify(ids.slice(0, 25)));
        }
    } catch (_) { }
}

function renderCategorizedEmergencies(emergencies, highlightedCaseId) {
    var tablePending = document.getElementById("tableBodyPending");
    var tableDispatched = document.getElementById("tableBodyDispatched");
    var tableResolved = document.getElementById("tableBodyResolved");
    var patientSubmittedBody = document.getElementById("tableBodyPatientSubmitted");
    var patientSubmittedSection = document.getElementById("patientSubmittedSection");
    var patientSubmittedBadge = document.getElementById("badgePatientSubmittedCount");
    var patientSubmittedSub = document.getElementById("patientSubmittedSubtitle");
    var legacyBody = document.getElementById("emergencyTableBody");

    var pendingCases = [];
    var dispatchedCases = [];
    var resolvedCases = [];

    (emergencies || []).forEach(function (c) {
        var st = (c.status || "").toLowerCase();
        if (st === "resolved" || st === "closed" || st === "completed") {
            resolvedCases.push(c);
        } else if (st.includes("ambulance") || st.includes("sent") || st.includes("dispatched") || st.includes("en route")) {
            dispatchedCases.push(c);
        } else {
            pendingCases.push(c);
        }
    });

    // 1. Update Overview Metric Cards (Admin Portal)
    var emgTotal = document.getElementById("emgTotal");
    var emgActive = document.getElementById("emgActive");
    var emgDispatched = document.getElementById("emgDispatched");
    var emgResolved = document.getElementById("emgResolved");
    var adminEmgCount = document.getElementById("adminEmergencyCount");

    var fmt = function (num) {
        return num < 10 ? "0" + num : "" + num;
    };

    if (emgTotal) emgTotal.textContent = fmt(emergencies.length);
    if (emgActive) emgActive.textContent = fmt(pendingCases.length);
    if (emgDispatched) emgDispatched.textContent = fmt(dispatchedCases.length);
    if (emgResolved) emgResolved.textContent = fmt(resolvedCases.length);
    if (adminEmgCount) adminEmgCount.textContent = fmt(emergencies.length);

    // 2. Update Filter Tab Count Badges
    var countAll = document.getElementById("countAll");
    var countPending = document.getElementById("countPending");
    var countDispatched = document.getElementById("countDispatched");
    var countResolved = document.getElementById("countResolved");

    if (countAll) countAll.textContent = emergencies.length;
    if (countPending) countPending.textContent = pendingCases.length;
    if (countDispatched) countDispatched.textContent = dispatchedCases.length;
    if (countResolved) countResolved.textContent = resolvedCases.length;

    // 3. Update Section Headers Count Badges
    var badgePendingCount = document.getElementById("badgePendingCount");
    var badgeDispatchedCount = document.getElementById("badgeDispatchedCount");
    var badgeResolvedCount = document.getElementById("badgeResolvedCount");

    if (badgePendingCount) badgePendingCount.textContent = `${pendingCases.length} Awaiting Dispatch`;
    if (badgeDispatchedCount) badgeDispatchedCount.textContent = `${dispatchedCases.length} Dispatched`;
    if (badgeResolvedCount) badgeResolvedCount.textContent = `${resolvedCases.length} Closed`;

    // 4. Render Admin Dispatch Table Bodies
    if (tablePending) {
        tablePending.innerHTML = renderEmergencyRows(pendingCases, "pending", highlightedCaseId);
    }
    if (tableDispatched) {
        tableDispatched.innerHTML = renderEmergencyRows(dispatchedCases, "dispatched", highlightedCaseId);
    }
    if (tableResolved) {
        tableResolved.innerHTML = renderEmergencyRows(resolvedCases, "resolved", highlightedCaseId);
    }

    // 5. Render Read-Only Per-Profile Patient/Doctor Submitted Requests Status Table
    if (patientSubmittedBody && patientSubmittedSection) {
        var currentEmail = getCurrentUserEmail();
        var myIds = getSubmittedPatientCaseIds(currentEmail);
        var myCases = (emergencies || []).filter(function (c) {
            var caseOwner = (c.patient_email || "").trim().toLowerCase();
            if (caseOwner) {
                return Boolean(currentEmail && caseOwner === currentEmail);
            }
            return myIds.indexOf(c.case_id) !== -1;
        });

        if (patientSubmittedSub) {
            patientSubmittedSub.textContent = currentEmail
                ? ("Showing requests submitted by " + currentEmail + " (sent to Hospital Admin for dispatch)")
                : "Requests forwarded to Hospital Admin Portal for ambulance assignment & dispatch";
        }

        if (myCases.length === 0) {
            patientSubmittedSection.style.display = "none";
        } else {
            patientSubmittedSection.style.display = "block";
            if (patientSubmittedBadge) {
                patientSubmittedBadge.textContent = myCases.length + " Submitted";
            }
            patientSubmittedBody.innerHTML = myCases.map(function (c) {
                var p = (c.priority || "").toLowerCase();
                var priorityClass = p === "critical" ? "occupied" : (p === "high" ? "warning" : "available");
                var st = (c.status || "").toLowerCase();
                var displayStatus = "Sent to Admin Dispatch";
                var statusClass = "warning";
                if (st === "resolved" || st === "closed" || st === "completed") {
                    displayStatus = "Resolved ✓";
                    statusClass = "available";
                } else if (st.includes("ambulance") || st.includes("sent") || st.includes("dispatched") || st.includes("en route")) {
                    displayStatus = "🚑 Ambulance Dispatched";
                    statusClass = "warning";
                }
                var isHighlighted = highlightedCaseId && c.case_id === highlightedCaseId;
                var rowClass = isHighlighted ? ' class="newly-added-case"' : "";
                return `
                    <tr${rowClass}>
                        <td><strong>${escapeHtml(c.case_id)}</strong></td>
                        <td>${escapeHtml(c.emergency_type)}</td>
                        <td>${escapeHtml(c.location)}</td>
                        <td>${escapeHtml(c.hospital_name)}</td>
                        <td><span class="status ${priorityClass}">${escapeHtml(c.priority)}</span></td>
                        <td><span class="status ${statusClass}">${escapeHtml(displayStatus)}</span></td>
                    </tr>
                `;
            }).join("");
        }
    }

    if (legacyBody) {
        legacyBody.innerHTML = renderEmergencyRows(emergencies, "all", highlightedCaseId);
    }
}

async function loadEmergencyDashboard() {
    var tablePending = document.getElementById("tableBodyPending");
    var patientSubmittedBody = document.getElementById("tableBodyPatientSubmitted");
    var legacyBody = document.getElementById("emergencyTableBody");
    if (!tablePending && !patientSubmittedBody && !legacyBody) return; // Not on emergency or admin dispatch page

    var isAdminQueueView = Boolean(tablePending);
    var currentEmail = getCurrentUserEmail();

    // Immediate initial render from cached/local data
    renderCategorizedEmergencies(cachedEmergencies);

    try {
        var client = getApiClient();
        var results = await Promise.all([
            client.getEmergencySummary().catch(function () { return null; }),
            client.getEmergencies(isAdminQueueView ? null : currentEmail).catch(function () { return null; })
        ]);
        var liveEmergencies = results[1];

        if (Array.isArray(liveEmergencies)) {
            if (isAdminQueueView) {
                // Admin sees all backend cases plus any unsynced local patient submissions
                var byId = {};
                liveEmergencies.forEach(function (item) {
                    if (item && item.case_id) byId[item.case_id] = item;
                });
                var merged = liveEmergencies.slice();
                cachedEmergencies.forEach(function (localItem) {
                    if (localItem && localItem.case_id && !byId[localItem.case_id] && localItem.patient_email) {
                        merged.unshift(localItem);
                    }
                });
                cachedEmergencies = merged;
                saveEmergenciesToStorage(cachedEmergencies);
                renderCategorizedEmergencies(cachedEmergencies);
            } else {
                // Patient/Doctor view shows ONLY records belonging strictly to currentEmail
                var localOwn = cachedEmergencies.filter(function (c) {
                    return c && c.patient_email && c.patient_email.toLowerCase() === currentEmail;
                });
                var seenOwn = {};
                var ownCombined = [];
                liveEmergencies.forEach(function (item) {
                    if (item && item.case_id) {
                        seenOwn[item.case_id] = true;
                        ownCombined.push(item);
                    }
                });
                localOwn.forEach(function (item) {
                    if (item && item.case_id && !seenOwn[item.case_id]) {
                        ownCombined.push(item);
                    }
                });
                renderCategorizedEmergencies(ownCombined);
            }
        }
    } catch (err) {
        console.warn("[Emergency Dashboard] Error fetching live backend emergencies, using cached:", err);
    }
}

function handleEmergencyTypeChange(selectedValue) {
    var wrap = document.getElementById("emgCustomTypeWrap");
    var customInput = document.getElementById("emgCustomType");
    if (!wrap || !customInput) return;

    if (selectedValue === "Other") {
        wrap.style.display = "block";
        customInput.required = true;
        var isA11y = window.MedichainA11y && window.MedichainA11y.isAccessible && window.MedichainA11y.isAccessible();
        if (isA11y) {
            window._a11yAwaitingCustomEmergency = true;
            window.MedichainA11y.speak("Other emergency type selected. Press Spacebar and speak your emergency, or type it.");
        } else {
            window._a11yAwaitingCustomEmergency = false;
            customInput.focus();
        }
    } else {
        wrap.style.display = "none";
        customInput.required = false;
        customInput.value = "";
        window._a11yAwaitingCustomEmergency = false;
    }
}

async function handleEmergencySubmit(event) {
    if (event) {
        event.preventDefault();
        if (event.stopPropagation) event.stopPropagation();
    }

    var typeEl = document.getElementById("emgType");
    var priorityEl = document.getElementById("emgPriority");
    var locEl = document.getElementById("emgLocation");
    var hospEl = document.getElementById("emgHospital");
    var statusEl = document.getElementById("emgFormStatus");
    var submitBtn = document.getElementById("emgSubmitBtn");

    if (!typeEl || !locEl || !hospEl) return false;

    var emergency_type = typeEl.value.trim();
    var customTypeEl = document.getElementById("emgCustomType");
    if (emergency_type === "Other") {
        var customVal = customTypeEl ? customTypeEl.value.trim() : "";
        if (!customVal) {
            if (statusEl) {
                statusEl.textContent = "Please specify the other emergency type.";
                statusEl.style.color = "#b91c1c";
            }
            if (customTypeEl) customTypeEl.focus();
            return false;
        }
        emergency_type = customVal;
    }
    var priority = priorityEl ? priorityEl.value : "Critical";
    var location = locEl.value.trim();
    var hospital_name = hospEl.value.trim();

    if (!emergency_type || !location || !hospital_name) {
        if (statusEl) {
            statusEl.textContent = "Please fill all required fields.";
            statusEl.style.color = "#b91c1c";
        }
        return false;
    }

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="spinner"></span> Logging case...';
    }
    if (statusEl) {
        statusEl.textContent = "Transmitting to emergency coordination dispatch...";
        statusEl.style.color = "#0e7490";
    }

    // Generate local fallback case code
    var maxNum = 0;
    cachedEmergencies.forEach(function (item) {
        var match = (item.case_id || "").match(/\d+/);
        if (match) {
            var n = parseInt(match[0], 10);
            if (n > maxNum) maxNum = n;
        }
    });
    var nextId = "EMG" + String(maxNum + 1).padStart(3, "0");

    var submitEmail = getCurrentUserEmail();
    var newCaseObj = {
        case_id: nextId,
        patient_email: submitEmail || null,
        emergency_type: emergency_type,
        location: location,
        hospital_name: hospital_name,
        priority: priority,
        status: "In Progress"
    };

    // 1. Optimistically add to cachedEmergencies scoped to this patient email so Admin sees it and only this patient sees it
    addSubmittedPatientCaseId(newCaseObj.case_id, submitEmail);
    cachedEmergencies.unshift(newCaseObj);
    saveEmergenciesToStorage(cachedEmergencies);
    renderCategorizedEmergencies(cachedEmergencies, newCaseObj.case_id);

    // 2. Scroll to Submitted Confirmation / Dispatch view if present
    var scrollTarget = document.getElementById("sectionPending") || document.getElementById("patientSubmittedSection");
    if (scrollTarget) {
        scrollTarget.style.display = "block";
        try {
            scrollTarget.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } catch (_) { }
    }

    try {
        var client = getApiClient();
        var serverCase = await client.createEmergency({
            patient_email: submitEmail || null,
            emergency_type: emergency_type,
            priority: priority,
            location: location,
            hospital_name: hospital_name,
            status: "In Progress"
        });

        if (serverCase && serverCase.case_id) {
            newCaseObj.case_id = serverCase.case_id;
            addSubmittedPatientCaseId(serverCase.case_id, submitEmail);
            saveEmergenciesToStorage(cachedEmergencies);
            renderCategorizedEmergencies(cachedEmergencies, serverCase.case_id);
        }

        if (statusEl) {
            statusEl.innerHTML = `✅ <strong>Case Logged:</strong> Assigned ID <code>${escapeHtml(newCaseObj.case_id)}</code>. Sent to <em>Hospital Admin Dispatch Portal</em>.`;
            statusEl.style.color = "#15803d";
        }
        if (window.MedichainA11y && window.MedichainA11y.isAccessible && window.MedichainA11y.isAccessible()) {
            window.MedichainA11y.speak("Emergency request logged with ID " + newCaseObj.case_id + " and forwarded to the Hospital Admin Portal for dispatch.");
        }
    } catch (err) {
        console.warn("[Emergency Submission] Server offline, stored locally for Admin dispatch queue:", err);
        if (statusEl) {
            statusEl.innerHTML = `✅ <strong>Case Logged (Local Queue):</strong> Assigned ID <code>${escapeHtml(newCaseObj.case_id)}</code>. Sent to <em>Hospital Admin Dispatch Portal</em>.`;
            statusEl.style.color = "#15803d";
        }
    } finally {
        // Reset form
        typeEl.value = "";
        handleEmergencyTypeChange("");
        locEl.value = "";
        hospEl.value = "";
        resetEmergencyLocationUI();

        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = "🚨 Submit Emergency Request";
        }
    }

    return false;
}

// --------------------------------------------------------------------------
// Smart Emergency Location & Nearby Hospital Detection (Nominatim + Overpass)
// --------------------------------------------------------------------------
var nearbyHospitalsCache = [];
var emgLocationDebounceTimer = null;
var lastGeocodedLocationQuery = "";
var lastSelectedAutoHospital = "";

function resetEmergencyLocationUI() {
    nearbyHospitalsCache = [];
    lastGeocodedLocationQuery = "";
    lastSelectedAutoHospital = "";

    var locStatus = document.getElementById("emgLocationStatus");
    var hospStatus = document.getElementById("emgHospitalStatus");
    var hospSelect = document.getElementById("emgHospitalSelect");
    var container = document.getElementById("nearbyHospitalsContainer");
    var listEl = document.getElementById("nearbyHospitalsList");

    if (locStatus) {
        locStatus.textContent = "";
        locStatus.className = "emg-helper-status";
    }
    if (hospStatus) {
        hospStatus.textContent = "";
        hospStatus.className = "emg-helper-status";
    }
    if (hospSelect) {
        hospSelect.innerHTML = "";
        hospSelect.style.display = "none";
    }
    if (listEl) listEl.innerHTML = "";
    if (container) container.style.display = "none";
}

function setHelperStatus(elId, message, type) {
    var el = document.getElementById(elId);
    if (!el) return;
    el.className = "emg-helper-status" + (type ? " status-" + type : "");
    el.innerHTML = message;
}

function calculateHaversineKm(lat1, lon1, lat2, lon2) {
    var toRad = function (deg) { return deg * (Math.PI / 180); };
    var R = 6371;
    var dLat = toRad(lat2 - lat1);
    var dLon = toRad(lon2 - lon1);
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
    var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
}

function formatNominatimAddress(data) {
    if (!data) return "";
    var addr = data.address || {};
    var parts = [];
    var street = [addr.house_number, addr.road || addr.pedestrian || addr.residential].filter(Boolean).join(" ");
    if (street) parts.push(street);
    var area = addr.neighbourhood || addr.suburb || addr.quarter || addr.village || addr.town || addr.city_district;
    if (area && parts.indexOf(area) === -1) parts.push(area);
    var city = addr.city || addr.county || addr.state_district;
    if (city && parts.indexOf(city) === -1) parts.push(city);
    if (addr.state && parts.indexOf(addr.state) === -1) parts.push(addr.state);
    if (parts.length > 0) return parts.join(", ");
    return data.display_name || "";
}

function formatOsmHospitalAddress(tags) {
    if (!tags) return "Address details unavailable";
    if (tags["addr:full:en"] || tags["addr:full"]) return tags["addr:full:en"] || tags["addr:full"];
    var parts = [];
    var street = [tags["addr:housenumber"], tags["addr:street:en"] || tags["addr:street"]].filter(Boolean).join(" ");
    if (street) parts.push(street);
    var area = tags["addr:suburb:en"] || tags["addr:suburb"] || tags["addr:neighbourhood"] || tags["addr:locality"];
    if (area) parts.push(area);
    var city = tags["addr:city:en"] || tags["addr:city"] || tags["addr:town"] || tags["addr:district"];
    if (city && parts.indexOf(city) === -1) parts.push(city);
    return parts.length > 0 ? parts.join(", ") : "Nearby medical facility";
}

function hasNonLatinScript(text) {
    return /[^\u0000-\u024F\s,.\-\/()0-9]/.test(text || "");
}

function fetchWithTimeout(url, options, timeoutMs) {
    if (typeof AbortController === "undefined") {
        return fetch(url, options || {});
    }
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, timeoutMs || 3500);
    var opts = Object.assign({}, options || {}, { signal: controller.signal });
    return fetch(url, opts).finally(function () { clearTimeout(timer); });
}

function getNearbyCacheKey(lat, lon) {
    return "medichain_nearby_" + lat.toFixed(2) + "_" + lon.toFixed(2);
}

async function resolveReadableLocation(lat, lon, locInput, btn) {
    try {
        var url = "https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=" + encodeURIComponent(lat) + "&lon=" + encodeURIComponent(lon) + "&addressdetails=1&accept-language=en";
        var resp = await fetchWithTimeout(url, { headers: { "Accept": "application/json" } }, 3500);
        if (!resp.ok) throw new Error("Reverse geocoding failed (" + resp.status + ")");
        var data = await resp.json();
        var readable = formatNominatimAddress(data);
        if (!readable || hasNonLatinScript(readable)) {
            try {
                var bdcResp = await fetchWithTimeout(
                    "https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=" + encodeURIComponent(lat) + "&longitude=" + encodeURIComponent(lon) + "&localityLanguage=en",
                    {},
                    3000
                );
                if (bdcResp.ok) {
                    var bdc = await bdcResp.json();
                    var bdcParts = [bdc.locality, bdc.city, bdc.principalSubdivision, bdc.countryName].filter(Boolean);
                    var uniqueParts = bdcParts.filter(function (item, idx) { return bdcParts.indexOf(item) === idx; });
                    var englishAddr = uniqueParts.join(", ");
                    if (englishAddr && !hasNonLatinScript(englishAddr)) {
                        readable = englishAddr;
                    }
                }
            } catch (_) { }
        }
        locInput.value = readable || (lat.toFixed(5) + ", " + lon.toFixed(5));
        lastGeocodedLocationQuery = locInput.value.trim();
        setHelperStatus("emgLocationStatus", "Location detected via GPS.", "success");
    } catch (geoErr) {
        console.warn("[Emergency Location] Reverse geocode fallback:", geoErr);
        locInput.value = lat.toFixed(5) + ", " + lon.toFixed(5);
        lastGeocodedLocationQuery = locInput.value.trim();
        setHelperStatus("emgLocationStatus", "Coordinates detected.", "success");
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = "📍 Use Current Location";
        }
    }
}

async function detectCurrentLocation() {
    var locInput = document.getElementById("emgLocation");
    var btn = document.getElementById("btnUseCurrentLocation");
    if (!locInput) return;

    if (!navigator.geolocation) {
        setHelperStatus("emgLocationStatus", "Geolocation is not supported by your browser. Please type the address manually.", "error");
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="spinner"></span> Detecting...';
    }
    setHelperStatus("emgLocationStatus", '<span class="spinner"></span> Detecting your current location...', "loading");

    navigator.geolocation.getCurrentPosition(
        function (position) {
            var lat = position.coords.latitude;
            var lon = position.coords.longitude;
            lastGeocodedLocationQuery = "";
            // Fire hospital lookup and English address resolution IN PARALLEL for instant response
            fetchNearbyHospitals(lat, lon);
            resolveReadableLocation(lat, lon, locInput, btn);
        },
        function (err) {
            var msg = "Unable to detect location. Please type your incident location manually.";
            if (err && err.code === 1) {
                msg = "Location permission denied. Please allow location access or type your address manually.";
            } else if (err && err.code === 2) {
                msg = "Location unavailable. Please type your incident location manually.";
            } else if (err && err.code === 3) {
                msg = "Location request timed out. Please try again or type manually.";
            }
            setHelperStatus("emgLocationStatus", msg, "error");
            loadFallbackBackendHospitals("Showing registered hospitals. Allow GPS or type location for distance sorting.", locInput ? locInput.value : "", null, null);
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = "📍 Use Current Location";
            }
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 120000 }
    );
}

var LOCAL_PLACE_COORDS = [
    { keys: ["mangaluru", "mangalore", "hampankatta", "state bank"], lat: 12.8698, lon: 74.8430 },
    { keys: ["kadri", "kankanady", "falnir", "bendoor", "balmatta", "pumpwell"], lat: 12.8790, lon: 74.8595 },
    { keys: ["bejai", "lalbagh", "ballalbagh", "kodialbail", "mannagudda"], lat: 12.8886, lon: 74.8419 },
    { keys: ["surathkal", "nitk", "kulai", "panambur", "baikampady"], lat: 13.0108, lon: 74.7943 },
    { keys: ["derlakatte", "thokkottu", "ullal", "konaje"], lat: 12.8115, lon: 74.8842 },
    { keys: ["neermarga", "vamanjoor", "moodushedde", "bondel", "kavoor", "bajpe"], lat: 12.9056, lon: 74.9008 },
    { keys: ["benjanapadavu", "bantwal", "bc road", "farangipete", "modankap"], lat: 12.8913, lon: 75.0345 },
    { keys: ["puttur", "uppangala", "kabaka"], lat: 12.7596, lon: 75.2027 },
    { keys: ["moodabidri", "moodbidri", "belthangady", "ujire"], lat: 13.0688, lon: 74.9935 },
    { keys: ["udupi", "manipal", "kadiyali", "malpe"], lat: 13.3409, lon: 74.7421 },
    { keys: ["kundapura", "karkala", "kaup"], lat: 13.6213, lon: 74.6901 },
    { keys: ["kasaragod", "kasargod", "kumbla", "manjeshwar"], lat: 12.4996, lon: 74.9869 },
    { keys: ["bengaluru", "bangalore", "mg road", "shivajinagar", "majestic"], lat: 12.9716, lon: 77.5946 },
    { keys: ["indiranagar", "hal", "domlur", "cv raman nagar"], lat: 12.9784, lon: 77.6408 },
    { keys: ["koramangala", "btm", "hsr", "jayanagar", "jp nagar"], lat: 12.9352, lon: 77.6245 },
    { keys: ["whitefield", "marathahalli", "bellandur", "brookefield"], lat: 12.9698, lon: 77.7500 },
    { keys: ["hebbal", "yelahanka", "malleswaram", "rajajinagar", "yeshwanthpur"], lat: 13.0358, lon: 77.5970 },
    { keys: ["electronic city", "bommasandra", "bannerghatta"], lat: 12.8452, lon: 77.6602 },
    { keys: ["mysuru", "mysore", "vijayanagar"], lat: 12.2958, lon: 76.6394 },
    { keys: ["hassan", "sakleshpur", "chikkamagaluru"], lat: 13.0072, lon: 76.0962 },
    { keys: ["hubballi", "hubli", "dharwad", "belagavi", "belgaum"], lat: 15.3647, lon: 75.1240 },
    { keys: ["mumbai", "andheri", "bandra", "dadar", "colaba", "powai", "thane"], lat: 19.0760, lon: 72.8777 },
    { keys: ["pune", "shivaji nagar", "kothrud", "hinjewadi", "wakad"], lat: 18.5204, lon: 73.8567 },
    { keys: ["delhi", "new delhi", "connaught", "saket", "dwarka", "rohini"], lat: 28.6139, lon: 77.2090 },
    { keys: ["hyderabad", "banjara hills", "jubilee hills", "gachibowli", "madhapur", "secunderabad"], lat: 17.3850, lon: 78.4867 },
    { keys: ["chennai", "adyar", "t nagar", "anna nagar", "velachery", "guindy"], lat: 13.0827, lon: 80.2707 },
    { keys: ["kochi", "ernakulam", "edappally", "kakkanad", "kaloor"], lat: 9.9312, lon: 76.2673 },
    { keys: ["kolkata", "salt lake", "park street", "howrah"], lat: 22.5726, lon: 88.3639 }
];

var LOCAL_HOSPITAL_DIRECTORY = [
    { name: "KMC Hospital, Ambedkar Circle", address: "Dr B R Ambedkar Circle, Hampankatta, Mangaluru", lat: 12.8736, lon: 74.8482 },
    { name: "Father Muller Medical College Hospital", address: "Kankanady, Mangaluru", lat: 12.8648, lon: 74.8639 },
    { name: "A.J. Hospital & Research Centre", address: "NH-66, Kuntikana, Bejai, Mangaluru", lat: 12.9006, lon: 74.8473 },
    { name: "Unity Care & Health Centre", address: "Highlands, Falnir, Mangaluru", lat: 12.8673, lon: 74.8533 },
    { name: "Indiana Hospital & Heart Institute", address: "Pumpwell, Mangaluru", lat: 12.8678, lon: 74.8726 },
    { name: "Wenlock District Hospital", address: "Hampankatta, Mangaluru", lat: 12.8691, lon: 74.8427 },
    { name: "Yenepoya Medical College Hospital", address: "Deralakatte, Mangaluru", lat: 12.8112, lon: 74.8835 },
    { name: "K.S. Hegde Medical Academy Hospital (Justice K.S. Hegde)", address: "Deralakatte, Mangaluru", lat: 12.8056, lon: 74.8856 },
    { name: "Srinivas Institute of Medical Sciences Hospital", address: "Mukka, Surathkal, Mangaluru", lat: 13.0273, lon: 74.7905 },
    { name: "Padmavathi Hospital", address: "Surathkal, Mangaluru", lat: 12.9874, lon: 74.8017 },
    { name: "Bantwal Taluk Government Hospital", address: "B.C. Road, Bantwal, Dakshina Kannada", lat: 12.8895, lon: 75.0352 },
    { name: "Somayaji Hospital", address: "B.C. Road, Bantwal, Dakshina Kannada", lat: 12.8878, lon: 75.0331 },
    { name: "Adarsha Hospital, Puttur", address: "Main Road, Puttur, Dakshina Kannada", lat: 12.7621, lon: 75.2036 },
    { name: "Kasturba Hospital, Manipal", address: "Tiger Circle, Manipal, Udupi", lat: 13.3536, lon: 74.7867 },
    { name: "Adarsha Hospital, Udupi", address: "Kadiyali, Udupi", lat: 13.3414, lon: 74.7524 },
    { name: "Kasaragod General Hospital", address: "Taluk Office Road, Kasaragod", lat: 12.5015, lon: 74.9896 },
    { name: "Manipal Hospital, Old Airport Road", address: "HAL Old Airport Road, Indiranagar, Bengaluru", lat: 12.9583, lon: 77.6488 },
    { name: "St. John's Medical College Hospital", address: "Sarjapur Road, Koramangala, Bengaluru", lat: 12.9293, lon: 77.6208 },
    { name: "Apollo Hospitals, Bannerghatta Road", address: "Bannerghatta Road, Bengaluru", lat: 12.8958, lon: 77.5985 },
    { name: "Aster CMI Hospital", address: "Sahakara Nagar, Hebbal, Bengaluru", lat: 13.0543, lon: 77.5916 },
    { name: "Manipal Hospital, Whitefield", address: "ITPL Main Road, Whitefield, Bengaluru", lat: 12.9854, lon: 77.7289 },
    { name: "Narayana Health City", address: "Bommasandra, Electronic City, Bengaluru", lat: 12.8117, lon: 77.6946 },
    { name: "JSS Hospital, Mysuru", address: "M.G. Road, Mysuru", lat: 12.2974, lon: 76.6525 },
    { name: "Apollo BGS Hospitals, Mysuru", address: "Kuvempunagar, Mysuru", lat: 12.2889, lon: 76.6285 },
    { name: "Lilavati Hospital & Research Centre", address: "Bandra West, Mumbai", lat: 19.0511, lon: 72.8291 },
    { name: "Kokilaben Dhirubhai Ambani Hospital", address: "Andheri West, Mumbai", lat: 19.1312, lon: 72.8252 },
    { name: "Ruby Hall Clinic", address: "Sassoon Road, Pune", lat: 18.5337, lon: 73.8772 },
    { name: "AIIMS New Delhi", address: "Ansari Nagar, New Delhi", lat: 28.5672, lon: 77.2100 },
    { name: "Max Super Speciality Hospital, Saket", address: "Press Enclave Road, Saket, New Delhi", lat: 28.5276, lon: 77.2123 },
    { name: "Apollo Hospitals, Jubilee Hills", address: "Jubilee Hills, Hyderabad", lat: 17.4156, lon: 78.4126 },
    { name: "KIMS Hospitals, Secunderabad", address: "Minister Road, Secunderabad, Hyderabad", lat: 17.4366, lon: 78.4851 },
    { name: "Apollo Hospital, Greams Road", address: "Greams Lane, Chennai", lat: 13.0631, lon: 80.2518 },
    { name: "MIOT International", address: "Manapakkam, Chennai", lat: 13.0211, lon: 80.1846 },
    { name: "Aster Medcity", address: "Cheranalloor, Kochi", lat: 10.0442, lon: 76.2764 },
    { name: "Amrita Hospital, Kochi", address: "Edappally, Kochi", lat: 10.0329, lon: 76.2923 },
    { name: "Apollo Multispeciality Hospitals, Kolkata", address: "Canal Circular Road, Kolkata", lat: 22.5745, lon: 88.4017 }
];

function resolveLocalPlaceCoords(query) {
    var lower = (query || "").toLowerCase();
    if (!lower) return null;
    for (var i = 0; i < LOCAL_PLACE_COORDS.length; i++) {
        var entry = LOCAL_PLACE_COORDS[i];
        for (var j = 0; j < entry.keys.length; j++) {
            if (lower.indexOf(entry.keys[j]) !== -1) {
                return { lat: entry.lat, lon: entry.lon };
            }
        }
    }
    return null;
}

async function queryNominatimGeocode(trimmed) {
    var url = "https://nominatim.openstreetmap.org/search?format=jsonv2&q=" + encodeURIComponent(trimmed) + "&limit=1&accept-language=en";
    var resp = await fetchWithTimeout(url, { headers: { "Accept": "application/json" } }, 4000);
    if (!resp.ok) throw new Error("Nominatim geocode HTTP " + resp.status);
    var results = await resp.json();
    if (Array.isArray(results) && results.length > 0) {
        var lat = parseFloat(results[0].lat);
        var lon = parseFloat(results[0].lon);
        if (!isNaN(lat) && !isNaN(lon)) return { lat: lat, lon: lon };
    }
    throw new Error("Nominatim empty");
}

async function queryPhotonGeocode(trimmed) {
    var url = "https://photon.komoot.io/api/?q=" + encodeURIComponent(trimmed) + "&limit=1&lang=en";
    var resp = await fetchWithTimeout(url, { headers: { "Accept": "application/json" } }, 4000);
    if (!resp.ok) throw new Error("Photon geocode HTTP " + resp.status);
    var data = await resp.json();
    var features = Array.isArray(data && data.features) ? data.features : [];
    if (features.length > 0 && features[0].geometry && Array.isArray(features[0].geometry.coordinates)) {
        var coords = features[0].geometry.coordinates;
        var lon = parseFloat(coords[0]);
        var lat = parseFloat(coords[1]);
        if (!isNaN(lat) && !isNaN(lon)) return { lat: lat, lon: lon };
    }
    throw new Error("Photon geocode empty");
}

async function geocodeManualLocationAndFetchHospitals(query) {
    var trimmed = (query || "").trim();
    if (trimmed.length < 3 || trimmed === lastGeocodedLocationQuery) return;
    lastGeocodedLocationQuery = trimmed;

    setHelperStatus("emgHospitalStatus", '<span class="spinner"></span> Finding nearby hospitals for "' + escapeHtml(trimmed) + '"...', "loading");
    try {
        var geoPromise = (typeof Promise.any === "function")
            ? Promise.any([queryNominatimGeocode(trimmed), queryPhotonGeocode(trimmed)])
            : queryNominatimGeocode(trimmed);
        var coords = await geoPromise;
        if (coords && !isNaN(coords.lat) && !isNaN(coords.lon)) {
            await fetchNearbyHospitals(coords.lat, coords.lon, trimmed);
            return;
        }
    } catch (err) {
        console.warn("[Emergency Location] Online geocode unavailable, checking local coordinates:", err);
    }

    var localCoords = resolveLocalPlaceCoords(trimmed);
    if (localCoords) {
        await fetchNearbyHospitals(localCoords.lat, localCoords.lon, trimmed);
        return;
    }

    await loadFallbackBackendHospitals("No map match for \"" + escapeHtml(trimmed) + "\". Showing registered hospitals — select or type your local hospital.", trimmed, null, null);
}

async function queryPhotonHospitals(lat, lon) {
    var url = "https://photon.komoot.io/api/?q=hospital&lat=" + encodeURIComponent(lat) + "&lon=" + encodeURIComponent(lon) + "&limit=18&lang=en";
    var resp = await fetchWithTimeout(url, { headers: { "Accept": "application/json" } }, 6000);
    if (!resp.ok) throw new Error("Photon HTTP " + resp.status);
    var data = await resp.json();
    var features = Array.isArray(data && data.features) ? data.features : [];
    var results = [];
    features.forEach(function (f) {
        var props = f.properties || {};
        var coords = f.geometry && f.geometry.coordinates;
        if (!coords || coords.length < 2) return;
        var name = (props.name || "").trim();
        if (!name || hasNonLatinScript(name)) return;
        var hLon = parseFloat(coords[0]);
        var hLat = parseFloat(coords[1]);
        var dist = calculateHaversineKm(lat, lon, hLat, hLon);
        if (dist > 15) return;
        var addr = [props.street, props.district || props.locality, props.city, props.state].filter(Boolean).join(", ");
        results.push({
            name: name,
            distanceKm: dist,
            address: addr || "Nearby medical facility",
            lat: hLat,
            lon: hLon
        });
    });
    if (!results.length) throw new Error("Photon empty");
    return results;
}

async function queryOverpassEndpoint(endpointUrl, lat, lon) {
    var overpassQuery = "[out:json][timeout:7];nwr[\"amenity\"=\"hospital\"](around:10000," + lat + "," + lon + ");out center 20;";
    var resp = await fetchWithTimeout(
        endpointUrl,
        {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
            body: "data=" + encodeURIComponent(overpassQuery)
        },
        7500
    );
    if (!resp.ok) throw new Error("Overpass API HTTP " + resp.status);
    var data = await resp.json();
    var elements = Array.isArray(data && data.elements) ? data.elements : [];
    var results = [];
    elements.forEach(function (el) {
        var tags = el.tags || {};
        var name = (tags["name:en"] || tags.name || "").trim();
        if (!name) return;
        var hLat = el.lat !== undefined ? el.lat : (el.center ? el.center.lat : null);
        var hLon = el.lon !== undefined ? el.lon : (el.center ? el.center.lon : null);
        if (hLat === null || hLon === null) return;
        results.push({
            name: name,
            distanceKm: calculateHaversineKm(lat, lon, hLat, hLon),
            address: formatOsmHospitalAddress(tags),
            lat: hLat,
            lon: hLon
        });
    });
    if (!results.length) throw new Error("Overpass empty");
    return results;
}

async function queryOverpassHospitals(lat, lon) {
    var endpoints = [
        "https://overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter"
    ];
    if (typeof Promise.any === "function") {
        return Promise.any(endpoints.map(function (url) { return queryOverpassEndpoint(url, lat, lon); }));
    }
    return queryOverpassEndpoint(endpoints[0], lat, lon);
}

function normalizeHospitalResults(list) {
    var seenNames = {};
    list.forEach(function (item) {
        if (!item || !item.name) return;
        var key = item.name.toLowerCase();
        if (!seenNames[key] || item.distanceKm < seenNames[key].distanceKm) {
            seenNames[key] = item;
        }
    });
    var parsed = Object.keys(seenNames).map(function (k) { return seenNames[k]; });
    parsed.sort(function (a, b) { return a.distanceKm - b.distanceKm; });
    return parsed.slice(0, 10);
}

async function fetchNearbyHospitals(lat, lon, queryText) {
    var activeLocText = queryText || ((document.getElementById("emgLocation") && document.getElementById("emgLocation").value) || "").trim();
    // 1. Instant cache check (<10ms)
    try {
        var cachedRaw = sessionStorage.getItem(getNearbyCacheKey(lat, lon));
        if (cachedRaw) {
            var cached = JSON.parse(cachedRaw);
            if (cached && cached.ts && (Date.now() - cached.ts) < 300000 && Array.isArray(cached.items) && cached.items.length > 0) {
                nearbyHospitalsCache = cached.items;
                renderNearbyHospitals(cached.items, false);
                return;
            }
        }
    } catch (_) { }

    setHelperStatus("emgHospitalStatus", '<span class="spinner"></span> Finding nearest hospital...', "loading");

    // 2. Race fast Photon + trimmed Overpass in parallel (<= 3.5s max)
    try {
        var racePromise = (typeof Promise.any === "function")
            ? Promise.any([queryPhotonHospitals(lat, lon), queryOverpassHospitals(lat, lon)])
            : queryOverpassHospitals(lat, lon);

        var rawList = await racePromise;
        var parsed = normalizeHospitalResults(rawList);

        if (parsed.length === 0) {
            await loadFallbackBackendHospitals("No hospitals found within 10 km on map. Enter hospital name manually.", activeLocText, lat, lon);
            return;
        }

        try {
            sessionStorage.setItem(getNearbyCacheKey(lat, lon), JSON.stringify({ ts: Date.now(), items: parsed }));
        } catch (_) { }

        nearbyHospitalsCache = parsed;
        renderNearbyHospitals(parsed, false);
    } catch (err) {
        console.warn("[Emergency Hospitals] Fast map race timed out or unavailable, using location-matched directory:", err);
        await loadFallbackBackendHospitals("Showing nearby hospitals for your location.", activeLocText, lat, lon);
    }
}

async function loadFallbackBackendHospitals(emptyMessage, queryText, lat, lon) {
    var locQuery = (queryText || ((document.getElementById("emgLocation") && document.getElementById("emgLocation").value) || "")).trim();
    var targetLat = (typeof lat === "number" && !isNaN(lat)) ? lat : null;
    var targetLon = (typeof lon === "number" && !isNaN(lon)) ? lon : null;

    if (targetLat === null || targetLon === null) {
        var resolvedLocal = resolveLocalPlaceCoords(locQuery);
        if (resolvedLocal) {
            targetLat = resolvedLocal.lat;
            targetLon = resolvedLocal.lon;
        }
    }

    var backendMapped = [];
    try {
        var client = getApiClient();
        var hospitals = await client.getHospitals();
        if (Array.isArray(hospitals) && hospitals.length > 0) {
            backendMapped = hospitals.map(function (h) {
                var regCoords = resolveLocalPlaceCoords(h.location || h.name || "");
                return {
                    name: h.name,
                    distanceKm: (targetLat !== null && regCoords) ? calculateHaversineKm(targetLat, targetLon, regCoords.lat, regCoords.lon) : null,
                    address: h.location || "Registered platform hospital"
                };
            });
        }
    } catch (_) { }

    // 1. If coordinates are known, rank regional hospitals + registered hospitals by real distance
    if (targetLat !== null && targetLon !== null) {
        var dirCandidates = LOCAL_HOSPITAL_DIRECTORY.map(function (h) {
            return {
                name: h.name,
                distanceKm: calculateHaversineKm(targetLat, targetLon, h.lat, h.lon),
                address: h.address
            };
        });
        var combined = dirCandidates.concat(backendMapped.filter(function (b) { return b.distanceKm !== null; }));
        var nearby = combined.filter(function (h) { return h.distanceKm <= 60; });
        if (nearby.length > 0) {
            var sortedNearby = normalizeHospitalResults(nearby);
            nearbyHospitalsCache = sortedNearby;
            renderNearbyHospitals(sortedNearby, false);
            return;
        }
    }

    // 2. If text location matches any hospital address/name in directory or backend, prioritize those
    if (locQuery.length >= 3) {
        var tokens = locQuery.toLowerCase().split(/[\s,]+/).filter(function (t) { return t.length >= 3; });
        var allCandidates = LOCAL_HOSPITAL_DIRECTORY.concat(backendMapped);
        var textMatches = allCandidates.filter(function (h) {
            var hay = ((h.name || "") + " " + (h.address || "")).toLowerCase();
            return tokens.some(function (tok) { return hay.indexOf(tok) !== -1; });
        });
        if (textMatches.length > 0) {
            var deduped = [];
            var seen = {};
            textMatches.forEach(function (h) {
                var k = h.name.toLowerCase();
                if (!seen[k]) {
                    seen[k] = true;
                    deduped.push({ name: h.name, distanceKm: null, address: h.address });
                }
            });
            nearbyHospitalsCache = deduped.slice(0, 8);
            renderNearbyHospitals(nearbyHospitalsCache, false);
            return;
        }
    }

    // 3. Final fallback: registered hospitals (without falsely claiming City Hospital is nearest for an unmatched city)
    if (backendMapped.length > 0) {
        nearbyHospitalsCache = backendMapped;
        renderNearbyHospitals(backendMapped, true, locQuery);
        return;
    }

    nearbyHospitalsCache = [];
    var hospSelect = document.getElementById("emgHospitalSelect");
    var container = document.getElementById("nearbyHospitalsContainer");
    if (hospSelect) hospSelect.style.display = "none";
    if (container) container.style.display = "none";
    setHelperStatus("emgHospitalStatus", emptyMessage || "No nearby hospitals found. Please type one manually.", "error");
}

var lastAnnouncedHospitalName = "";

function renderNearbyHospitals(hospitals, isFallbackList, unmatchedLocationText) {
    var hospInput = document.getElementById("emgHospital");
    var hospSelect = document.getElementById("emgHospitalSelect");
    var container = document.getElementById("nearbyHospitalsContainer");
    var listEl = document.getElementById("nearbyHospitalsList");
    var countEl = document.getElementById("nearbyHospitalsCount");
    var priorityEl = document.getElementById("emgPriority");

    if (!listEl || !container || !hospSelect) return;

    hospSelect.innerHTML = '<option value="">-- Choose from ' + hospitals.length + (isFallbackList ? " registered" : " nearby") + " hospitals --</option>";
    hospitals.forEach(function (h) {
        var opt = document.createElement("option");
        opt.value = h.name;
        var distLabel = h.distanceKm !== null && h.distanceKm !== undefined ? " (" + h.distanceKm.toFixed(1) + " km)" : "";
        opt.textContent = h.name + distLabel;
        hospSelect.appendChild(opt);
    });
    hospSelect.style.display = "block";

    listEl.innerHTML = hospitals.map(function (h, idx) {
        var distText = h.distanceKm !== null && h.distanceKm !== undefined ? h.distanceKm.toFixed(1) + " km" : "Registered";
        var closestBadge = (!isFallbackList && idx === 0) ? '<span class="nearby-hospital-badge">Nearest Match</span>' : "";
        return `
            <div class="nearby-hospital-card" data-hospital-index="${idx}" onclick="selectNearbyHospital(${idx}, false)" role="button" tabindex="0">
                <div class="nearby-hospital-top">
                    <span class="nearby-hospital-name">${escapeHtml(h.name)}</span>
                    <span class="nearby-hospital-dist">${escapeHtml(distText)}</span>
                </div>
                <div class="nearby-hospital-addr">${escapeHtml(h.address)}</div>
                ${closestBadge}
            </div>
        `;
    }).join("");

    if (countEl) {
        countEl.textContent = hospitals.length + (isFallbackList ? " registered" : " nearby matches");
    }
    container.style.display = "block";

    var hasUnmatchedForeignLocation = Boolean(isFallbackList && unmatchedLocationText && unmatchedLocationText.length >= 3);
    var isCritical = priorityEl && priorityEl.value === "Critical";
    var currentVal = hospInput ? hospInput.value.trim() : "";

    if (!hasUnmatchedForeignLocation && (!currentVal || currentVal === lastSelectedAutoHospital || isCritical)) {
        selectNearbyHospital(0, true);
    } else if (hasUnmatchedForeignLocation && currentVal === lastSelectedAutoHospital && hospInput) {
        hospInput.value = "";
        lastSelectedAutoHospital = "";
    }

    var nearest = hospitals[0];
    var nearestDist = nearest.distanceKm !== null && nearest.distanceKm !== undefined ? " (" + nearest.distanceKm.toFixed(1) + " km)" : "";
    var statusText = hasUnmatchedForeignLocation
        ? ('Could not find exact map coordinates for "' + escapeHtml(unmatchedLocationText) + '". Showing registered hospitals or type your local hospital.')
        : ((isFallbackList ? "Showing registered hospitals. " : "Found " + hospitals.length + " hospitals nearby. ") + "Nearest: " + escapeHtml(nearest.name) + nearestDist + ".");
    setHelperStatus("emgHospitalStatus", statusText, hasUnmatchedForeignLocation ? "error" : "success");

    // Visually impaired voice feedback when nearby hospital is matched
    var isA11yActive = (window.MedichainA11y && typeof window.MedichainA11y.isAccessible === "function" && window.MedichainA11y.isAccessible()) || localStorage.getItem("medichain_mode") === "accessible";
    if (isA11yActive && window.MedichainA11y && typeof window.MedichainA11y.speak === "function") {
        var announceKey = hasUnmatchedForeignLocation ? ("unmatched:" + unmatchedLocationText) : nearest.name;
        if (announceKey !== lastAnnouncedHospitalName) {
            lastAnnouncedHospitalName = announceKey;
            var spokenHospitalMsg = hasUnmatchedForeignLocation
                ? ("Could not find map coordinates for " + unmatchedLocationText + ". Please speak or type your local hospital name.")
                : ("Nearest hospital selected: " + nearest.name + (nearest.distanceKm !== null && nearest.distanceKm !== undefined ? ", " + nearest.distanceKm.toFixed(1) + " kilometers away" : "") + ".");
            setTimeout(function () {
                try { window.MedichainA11y.speak(spokenHospitalMsg); } catch (_) { }
                if (!hasUnmatchedForeignLocation && typeof window.MedichainA11y.tryAutoSubmitEmergency === "function") {
                    setTimeout(function () {
                        try { window.MedichainA11y.tryAutoSubmitEmergency(true); } catch (_) { }
                    }, 900);
                }
            }, 600);
        } else if (!hasUnmatchedForeignLocation && typeof window.MedichainA11y.tryAutoSubmitEmergency === "function") {
            setTimeout(function () {
                try { window.MedichainA11y.tryAutoSubmitEmergency(true); } catch (_) { }
            }, 400);
        }
    }
}

function selectNearbyHospital(index, isAuto) {
    var hospital = nearbyHospitalsCache[index];
    if (!hospital) return;
    var hospInput = document.getElementById("emgHospital");
    var hospSelect = document.getElementById("emgHospitalSelect");

    if (hospInput) hospInput.value = hospital.name;
    if (hospSelect) hospSelect.value = hospital.name;
    if (isAuto) lastSelectedAutoHospital = hospital.name;

    var cards = document.querySelectorAll(".nearby-hospital-card");
    cards.forEach(function (card, idx) {
        if (idx === index) card.classList.add("selected");
        else card.classList.remove("selected");
    });
}

function handleHospitalDropdownChange(selectedName) {
    var hospInput = document.getElementById("emgHospital");
    if (hospInput && selectedName) {
        hospInput.value = selectedName;
    }
    var idx = nearbyHospitalsCache.findIndex(function (h) { return h.name === selectedName; });
    var cards = document.querySelectorAll(".nearby-hospital-card");
    cards.forEach(function (card, i) {
        if (i === idx) card.classList.add("selected");
        else card.classList.remove("selected");
    });
}

function handlePriorityChange() {
    var priorityEl = document.getElementById("emgPriority");
    if (priorityEl && priorityEl.value === "Critical" && nearbyHospitalsCache.length > 0) {
        selectNearbyHospital(0, true);
    }
}

function setupEmergencyLocationListeners() {
    var locInput = document.getElementById("emgLocation");
    var hospInput = document.getElementById("emgHospital");
    if (locInput) {
        locInput.addEventListener("input", function () {
            clearTimeout(emgLocationDebounceTimer);
            var val = locInput.value;
            emgLocationDebounceTimer = setTimeout(function () {
                geocodeManualLocationAndFetchHospitals(val);
            }, 450);
        });
        locInput.addEventListener("change", function () {
            clearTimeout(emgLocationDebounceTimer);
            geocodeManualLocationAndFetchHospitals(locInput.value);
        });
    }
    if (hospInput) {
        hospInput.addEventListener("input", function () {
            var val = hospInput.value.trim().toLowerCase();
            var hospSelect = document.getElementById("emgHospitalSelect");
            var matchedIdx = nearbyHospitalsCache.findIndex(function (h) {
                return h.name.toLowerCase() === val;
            });
            if (hospSelect) {
                hospSelect.value = matchedIdx >= 0 ? nearbyHospitalsCache[matchedIdx].name : "";
            }
            var cards = document.querySelectorAll(".nearby-hospital-card");
            cards.forEach(function (card, i) {
                if (i === matchedIdx) card.classList.add("selected");
                else card.classList.remove("selected");
            });
        });
    }
}

async function updateCaseStatus(caseId, newStatus) {
    if (!caseId || !newStatus) return;

    // Immediately update local state
    var found = false;
    for (var i = 0; i < cachedEmergencies.length; i++) {
        if (cachedEmergencies[i].case_id === caseId) {
            cachedEmergencies[i].status = newStatus;
            found = true;
            break;
        }
    }
    if (found) {
        saveEmergenciesToStorage(cachedEmergencies);
        renderCategorizedEmergencies(cachedEmergencies, caseId);
    }

    try {
        var client = getApiClient();
        await client.updateEmergencyStatus(caseId, newStatus);
    } catch (err) {
        console.warn("[Emergency Status Update] Local update applied, server sync delayed:", err);
    }
}


// ============================================================================
// MODULE 4: AI PRELIMINARY REPORT ANALYSIS (reports.html)
// ============================================================================

function handleReportFileSelect(input) {
    var fileMessage = document.getElementById("fileMessage");
    if (!input || !input.files || !input.files.length) {
        if (fileMessage) fileMessage.textContent = "";
        return;
    }
    var file = input.files[0];
    var allowed = ["pdf", "png", "jpg", "jpeg"];
    var ext = file.name.split(".").pop().toLowerCase();
    if (!allowed.includes(ext)) {
        if (fileMessage) {
            fileMessage.textContent = "⚠️ Unsupported format '." + ext + "'. Please choose PDF, PNG, or JPG.";
            fileMessage.style.color = "#b91c1c";
        }
        return;
    }
    if (fileMessage) {
        fileMessage.textContent = "📄 Ready to analyze: " + file.name + " (" + (file.size / 1024).toFixed(1) + " KB)";
        fileMessage.style.color = "#0369a1";
    }
}

async function analyzeReport() {
    var fileInput = document.getElementById("reportFile");
    var fileMessage = document.getElementById("fileMessage");
    var analysisResult = document.getElementById("analysisResult");
    var btn = document.getElementById("analyzeBtn");

    if (!fileInput || !fileInput.files.length) {
        if (fileMessage) {
            fileMessage.textContent = "⚠️ Please select a medical report file first.";
            fileMessage.style.color = "#b91c1c";
        }
        return;
    }

    var file = fileInput.files[0];
    var allowed = ["pdf", "png", "jpg", "jpeg"];
    var ext = file.name.split(".").pop().toLowerCase();

    if (!allowed.includes(ext)) {
        if (fileMessage) {
            fileMessage.textContent = "Unsupported format '." + ext + "'. Please upload PDF, PNG, or JPG.";
            fileMessage.style.color = "#b91c1c";
        }
        return;
    }

    if (file.size > 10 * 1024 * 1024) {
        if (fileMessage) {
            fileMessage.textContent = "File exceeds the 10 MB limit.";
            fileMessage.style.color = "#b91c1c";
        }
        return;
    }

    if (fileMessage) {
        fileMessage.textContent = "Selected: " + file.name + " (" + (file.size / 1024).toFixed(2) + " KB)";
        fileMessage.style.color = "#0f4c81";
    }

    if (btn) {
        btn.disabled = true;
        btn.textContent = "⏳ Analyzing Report...";
        btn.style.opacity = "0.7";
    }

    // Show loading state
    analysisResult.innerHTML = `
        <div style="padding: 20px; text-align: center;">
            <p><span class="spinner" style="width: 20px; height: 20px;"></span> <strong>Uploading and analyzing report with MEDICHAIN AI engine...</strong></p>
            <p style="font-size: 13px; color: #64748b; margin-top: 8px;">Processing through secure temporary memory pipeline. File will be automatically cleaned up.</p>
        </div>
    `;

    try {
        var client = getApiClient();
        var result = await client.uploadReport(file);

        if (result.is_medical === false || (result.status && result.status.indexOf("Rejected") !== -1)) {
            analysisResult.innerHTML = `
                <div style="background: #fff7ed; border-left: 5px solid #ea580c; padding: 22px; border-radius: 8px; color: #9a3412;">
                    <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
                        <span style="font-size: 24px;">🚫</span>
                        <h3 style="margin: 0; color: #c2410c; font-size: 19px;">I am only scanning reports related to health</h3>
                    </div>
                    <p style="font-size: 15px; margin: 10px 0 14px 0; line-height: 1.5; color: #7c2d12;">
                        The uploaded file (<strong>${escapeHtml(result.filename)}</strong>) is not recognized as a health or medical report. <strong>I am only scanning reports related to health.</strong>
                    </p>
                    <div style="background: #ffedd5; padding: 12px 16px; border-radius: 6px; font-size: 13px; color: #9a3412;">
                        <strong>Please upload a report related to health, such as:</strong>
                        <ul style="margin: 6px 0 0 18px; padding-left: 0;">
                            <li>Pathology & Blood Tests (CBC, Blood Sugar, Lipid Profile, Thyroid, etc.)</li>
                            <li>Doctor Prescriptions & Hospital Discharge Notes</li>
                            <li>Diagnostic Imaging (X-Ray, Ultrasound, CT, MRI)</li>
                            <li>Official Clinical Health Checkup Records</li>
                        </ul>
                    </div>
                </div>
            `;
            return;
        }

        // Observations HTML
        var observationsHtml = "";
        if (Array.isArray(result.key_observations)) {
            observationsHtml = result.key_observations
                .map(function (obs) { return `<li>${escapeHtml(obs)}</li>`; })
                .join("");
        }

        // Extracted Findings HTML (from PDF parser)
        var findingsBlockHtml = "";
        if (Array.isArray(result.extracted_findings) && result.extracted_findings.length > 0) {
            var findingsList = result.extracted_findings
                .map(function (f) { return `<li><code>${escapeHtml(f)}</code></li>`; })
                .join("");
            findingsBlockHtml = `
                <div class="report-section-block" style="border-left-color: #6366f1; margin-top: 15px;">
                    <h4 style="color: #4338ca;">🔬 Extracted Clinical Metrics & Lab Values from Document</h4>
                    <ul>${findingsList}</ul>
                </div>
            `;
        }

        // Questions HTML
        var questionsHtml = "";
        if (Array.isArray(result.suggested_questions_for_doctor)) {
            questionsHtml = result.suggested_questions_for_doctor
                .map(function (q) { return `<li>${escapeHtml(q)}</li>`; })
                .join("");
        }

        analysisResult.innerHTML = `
            <div style="margin-bottom: 15px;">
                <span class="api-badge live">✓ Temporary File Cleaned from Server Memory</span>
                <span class="api-badge ai">Status: ${escapeHtml(result.status || "Completed")}</span>
                <span class="api-badge live">Method: ${escapeHtml(result.extraction_method || "pdf_parser")}</span>
            </div>
            
            <h3 style="color: #0f4c81; margin-bottom: 8px;">${escapeHtml(result.summary_title || "Preliminary Report Summary")}</h3>
            
            <p style="font-size: 13px; color: #64748b; margin-bottom: 15px;">
                <strong>File:</strong> ${escapeHtml(result.filename)} | 
                <strong>Size:</strong> ${result.file_size_kb} KB | 
                <strong>Type:</strong> ${escapeHtml(result.content_type)}
            </p>

            <div class="report-section-block">
                <h4>📋 Key Clinical Observations</h4>
                <ul>${observationsHtml}</ul>
            </div>

            ${findingsBlockHtml}

            <div class="report-section-block" style="border-left-color: #059669; margin-top: 15px;">
                <h4 style="color: #065f46;">💬 Suggested Questions for Your Doctor</h4>
                <ul>${questionsHtml}</ul>
            </div>

            <p class="disclaimer" style="margin-top: 20px;">
                ⚠️ <strong>Medical Notice:</strong> ${escapeHtml(result.disclaimer)}
            </p>
        `;
    } catch (error) {
        analysisResult.innerHTML = `
            <div class="connection-banner error">
                <div>
                    <strong>Analysis Error:</strong> ${escapeHtml(error.message)}
                    <div style="font-size: 12px; margin-top: 4px;">Ensure the backend is running at <code>http://127.0.0.1:8000</code>.</div>
                </div>
            </div>
        `;
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = "Analyze Report";
            btn.style.opacity = "1";
        }
    }
}


// ============================================================================
// MAIN DASHBOARD OVERVIEW (index.html)
// ============================================================================

async function loadIndexOverview() {
    var statHospitals = document.getElementById("overviewHospitals");
    if (!statHospitals) return; // Not on index.html

    try {
        var client = getApiClient();
        var results = await Promise.all([
            client.getHospitals().catch(function () { return []; }),
            client.getResourceSummary().catch(function () { return null; }),
            client.getEmergencySummary().catch(function () { return null; })
        ]);
        var hospitals = results[0];
        var resourceSummary = results[1];
        var emergencySummary = results[2];

        if (Array.isArray(hospitals) && statHospitals) {
            statHospitals.textContent = 24 + hospitals.filter(function (h) { return !h.is_sample; }).length;
        }

        var statBeds = document.getElementById("overviewBeds");
        if (resourceSummary && statBeds) {
            statBeds.textContent = resourceSummary.available_beds;
        }

        var statEmergencies = document.getElementById("overviewEmergencies");
        if (emergencySummary && statEmergencies) {
            var count = emergencySummary.active_emergencies;
            statEmergencies.textContent = count < 10 ? "0" + count : "" + count;
        }
    } catch (err) {
        console.warn("[Index Overview] Error loading live overview stats:", err);
    }
}


// ============================================================================
// NAVIGATION HELPER
// ============================================================================

function openFeature(feature) {
    var pages = {
        assistant: "assistant.html",
        resources: "resources.html",
        emergency: "emergency.html",
        reports: "reports.html"
    };

    if (pages[feature]) {
        window.location.href = pages[feature];
    }
}

// Authentication & Session Management
function getAuthUser() {
    var raw = localStorage.getItem("medichain_auth") || sessionStorage.getItem("medichain_auth");
    if (!raw) return null;
    try {
        return JSON.parse(raw);
    } catch (e) {
        return null;
    }
}

function handleLogout() {
    localStorage.removeItem("medichain_auth");
    sessionStorage.removeItem("medichain_auth");
    localStorage.removeItem("medichain_token");
    sessionStorage.removeItem("medichain_token");
    localStorage.removeItem("medichain_user");
    sessionStorage.removeItem("medichain_user");
    localStorage.removeItem("medichain_patient_name");
    sessionStorage.removeItem("medichain_welcomed_once");
    window.location.replace("login.html");
}

// Sidebar Minimize / Maximize (using the topbar hamburger toggle)
function toggleSidebar() {
    var sidebar = document.querySelector(".sidebar");
    if (!sidebar) return;

    sidebar.classList.toggle("collapsed");
    var isCollapsed = sidebar.classList.contains("collapsed");
    localStorage.setItem("medichain_sidebar_collapsed", isCollapsed ? "true" : "false");
}

function escapeHtml(str) {
    if (!str) return "";
    return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}


// ============================================================================
// DOM READY INITIALIZATION
// ============================================================================

document.addEventListener("DOMContentLoaded", function () {
    // 1. Restore sidebar minimized/maximized state
    var isCollapsed = localStorage.getItem("medichain_sidebar_collapsed") === "true";
    if (isCollapsed) {
        var sidebar = document.querySelector(".sidebar");
        if (sidebar) {
            sidebar.classList.add("collapsed");
        }
    }

    // 2. Enter key support for AI assistant
    var input = document.getElementById("userInput");
    if (input) {
        input.addEventListener("keydown", function (event) {
            if (event.key === "Enter") {
                sendMessage();
            }
        });
    }

    // 3. Attach emergency form submission & smart location listeners
    var emgForm = document.getElementById("emergencyForm");
    if (emgForm) {
        emgForm.addEventListener("submit", handleEmergencySubmit);
        setupEmergencyLocationListeners();
    }

    // 4. Dispatch page-specific live data fetchers
    checkAssistantOnlineStatus();
    loadIndexOverview();
    loadResourceDashboard();
    loadEmergencyDashboard();
});

// Explicit global registrations
if (typeof window !== "undefined") {
    window.analyzeReport = analyzeReport;
    window.handleReportFileSelect = handleReportFileSelect;
    window.sendMessage = sendMessage;
    window.askQuestion = askQuestion;
    window.toggleSidebar = toggleSidebar;
    window.toggleVoiceInput = toggleVoiceInput;
    window.handleLogout = handleLogout;
    window.filterEmergencyView = filterEmergencyView;
    window.updateCaseStatus = updateCaseStatus;
    window.handleEmergencySubmit = handleEmergencySubmit;
    window.handleEmergencyTypeChange = handleEmergencyTypeChange;
    window.detectCurrentLocation = detectCurrentLocation;
    window.selectNearbyHospital = selectNearbyHospital;
    window.handleHospitalDropdownChange = handleHospitalDropdownChange;
    window.handlePriorityChange = handlePriorityChange;
    window.toggleSpeech = toggleSpeech;
    window.stopSpeaking = stopSpeaking;
}
