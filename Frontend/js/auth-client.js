const AUTH_API = "http://localhost:8000/api/auth";

function setAuthMessage(el, msg, isError = false) {
    if (!el) return;
    el.textContent = msg;
    el.style.color = isError ? "#ff6b6b" : "#4cd97b";
}

export async function loginWithGmail(email, password, statusEl) {
    try {
        const res = await fetch(`${AUTH_API}/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password }),
        });
        const data = await res.json();
        if (!res.ok) {
            setAuthMessage(statusEl, data.detail || "Invalid Email or Password", true);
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
    try {
        const res = await fetch(`${AUTH_API}/register`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password, full_name: fullName, role }),
        });
        const data = await res.json();
        if (!res.ok) {
            setAuthMessage(statusEl, data.detail || "Registration failed.", true);
            return false;
        }
        setAuthMessage(statusEl, data.message || "Registered! Please log in.");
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