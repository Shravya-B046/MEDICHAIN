(async function enforceMedichainAuth() {
    const API_BASE = "http://localhost:8000";
    const token = sessionStorage.getItem("medichain_token");

    if (!token) {
        window.location.replace("login.html");
        return;
    }

    try {
        const res = await fetch(`${API_BASE}/api/auth/me`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
            sessionStorage.removeItem("medichain_token");
            sessionStorage.removeItem("medichain_user");
            window.location.replace("login.html");
            return;
        }
        const user = await res.json();
        sessionStorage.setItem("medichain_user", JSON.stringify(user));
    } catch (err) {
        sessionStorage.removeItem("medichain_token");
        window.location.replace("login.html");
    }
})();