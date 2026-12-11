(async function enforceMedichainAuth() {
    const API_BASE = "http://localhost:8000";
    const token = sessionStorage.getItem("medichain_token") || localStorage.getItem("medichain_token");

    if (!token) {
        window.location.replace("login.html");
        return;
    }

    sessionStorage.setItem("medichain_token", token);

    try {
        const res = await fetch(`${API_BASE}/api/auth/me`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401) {
            sessionStorage.removeItem("medichain_token");
            sessionStorage.removeItem("medichain_user");
            localStorage.removeItem("medichain_token");
            localStorage.removeItem("medichain_user");
            window.location.replace("login.html");
            return;
        }
        if (res.ok) {
            const user = await res.json();
            const userJson = JSON.stringify(user);
            sessionStorage.setItem("medichain_user", userJson);
            if (localStorage.getItem("medichain_token")) {
                localStorage.setItem("medichain_user", userJson);
            }
        }
    } catch (err) {
        // Keep persisted localStorage session if backend is temporarily unreachable
        if (!localStorage.getItem("medichain_token")) {
            sessionStorage.removeItem("medichain_token");
            window.location.replace("login.html");
        }
    }
})();