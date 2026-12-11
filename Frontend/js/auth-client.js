const AUTH_API = "http://localhost:8000/api/auth";
const GMAIL_REGEX = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@gmail\.com$/;
const ORG_EMAIL_REGEX = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.org$/;

export function isValidGmail(email) {
    const cleaned = String(email || "").trim().toLowerCase();
    const localPart = cleaned.split("@")[0] || "";
    return GMAIL_REGEX.test(cleaned) && !localPart.includes("..");
}

export function isValidOrgEmail(email) {
    const cleaned = String(email || "").trim().toLowerCase();
    const localPart = cleaned.split("@")[0] || "";
    return ORG_EMAIL_REGEX.test(cleaned) && !localPart.includes("..");
}

export function isValidPassword(password) {
    return (
        typeof password === "string" &&
        password.length >= 8 &&
        /[A-Za-z]/.test(password) &&
        /\d/.test(password)
    );
}

function extractErrorMessage(data, fallback) {
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
        return data.detail[0]?.msg?.replace(/^Value error,\s*/i, "") || fallback;
    }
    return data?.detail || fallback;
}

function setAuthMessage(el, msg, isError = false) {
    if (!el) return;
    el.textContent = msg;
    el.style.color = isError ? "#ff6b6b" : "#4cd97b";
}

export async function loginWithGmail(email, password, statusEl) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (!isValidGmail(normalizedEmail) || !isValidPassword(password)) {
        setAuthMessage(
            statusEl,
            "Invalid email or password. Please enter a valid Gmail account (@gmail.com) and a valid password (at least 8 characters with a letter and a number).",
            true
        );
        return false;
    }

    try {
        const res = await fetch(`${AUTH_API}/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: normalizedEmail, password }),
        });
        const data = await res.json();
        if (!res.ok) {
            setAuthMessage(
                statusEl,
                extractErrorMessage(
                    data,
                    "Invalid email or password. Please enter a valid Gmail account (@gmail.com) and password."
                ),
                true
            );
            return false;
        }
        sessionStorage.setItem("medichain_token", data.access_token);
        sessionStorage.setItem("medichain_user", JSON.stringify(data.user));
        setAuthMessage(statusEl, "Login successful. Redirecting...");
        window.location.href = "dashboard.html";
        return true;
    } catch {
        setAuthMessage(statusEl, "Unable to reach authentication server.", true);
        return false;
    }
}

export async function registerWithGmail({ email, password, fullName, role }, statusEl) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const cleanedName = String(fullName || "").trim();

    if (cleanedName.length < 2) {
        setAuthMessage(statusEl, "Please enter your full name (at least 2 characters).", true);
        return false;
    }

    if (!isValidGmail(normalizedEmail) || !isValidPassword(password)) {
        setAuthMessage(
            statusEl,
            "Invalid email or password. Please enter a valid Gmail account (@gmail.com) and a valid password (at least 8 characters with a letter and a number).",
            true
        );
        return false;
    }

    try {
        const res = await fetch(`${AUTH_API}/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: normalizedEmail, password, full_name: cleanedName, role }),
        });
        const data = await res.json();
        if (!res.ok) {
            setAuthMessage(statusEl, extractErrorMessage(data, "Registration failed."), true);
            return false;
        }
        setAuthMessage(statusEl, data.message || "Registered! Please log in.");
        return true;
    } catch {
        setAuthMessage(statusEl, "Unable to reach authentication server.", true);
        return false;
    }
}

export async function loginHospitalAdmin(email, password, statusEl) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if (!isValidOrgEmail(normalizedEmail) || !isValidPassword(password)) {
        setAuthMessage(
            statusEl,
            "Invalid email or password. Hospital Admin accounts require a valid organizational .org email address and a valid password (at least 8 characters with a letter and a number).",
            true
        );
        return false;
    }

    try {
        const res = await fetch(`${AUTH_API}/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: normalizedEmail, password, role: "Hospital Admin" }),
        });
        const data = await res.json();
        if (!res.ok) {
            setAuthMessage(
                statusEl,
                extractErrorMessage(
                    data,
                    "Invalid email or password. Hospital Admin accounts require a valid organizational .org email address."
                ),
                true
            );
            return false;
        }
        sessionStorage.setItem("medichain_token", data.access_token);
        sessionStorage.setItem("medichain_user", JSON.stringify(data.user));
        setAuthMessage(statusEl, "Login successful. Redirecting...");
        window.location.href = "admin.html";
        return true;
    } catch {
        setAuthMessage(statusEl, "Unable to reach authentication server.", true);
        return false;
    }
}

export async function registerHospitalAdmin({ email, password, fullName }, statusEl) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const cleanedName = String(fullName || "").trim();

    if (cleanedName.length < 2) {
        setAuthMessage(statusEl, "Please enter your full name (at least 2 characters).", true);
        return false;
    }

    if (!isValidOrgEmail(normalizedEmail) || !isValidPassword(password)) {
        setAuthMessage(
            statusEl,
            "Invalid email or password. Hospital Admin accounts require a valid organizational .org email address and a valid password (at least 8 characters with a letter and a number).",
            true
        );
        return false;
    }

    try {
        const res = await fetch(`${AUTH_API}/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: normalizedEmail, password, full_name: cleanedName, role: "Hospital Admin" }),
        });
        const data = await res.json();
        if (!res.ok) {
            setAuthMessage(statusEl, extractErrorMessage(data, "Registration failed."), true);
            return false;
        }
        setAuthMessage(statusEl, data.message || "Hospital Admin registered! Please log in.");
        return true;
    } catch {
        setAuthMessage(statusEl, "Unable to reach authentication server.", true);
        return false;
    }
}

export async function requestPasswordReset(email, statusEl) {
    const res = await fetch(`${AUTH_API}/forgot-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
    });
    const data = await res.json();
    setAuthMessage(statusEl, data.message || "Verification code sent.", !res.ok);
}

export async function confirmPasswordReset(email, token, newPassword, statusEl) {
    const res = await fetch(`${AUTH_API}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, token, new_password: newPassword }),
    });
    const data = await res.json();
    setAuthMessage(statusEl, data.detail || data.message, !res.ok);
}