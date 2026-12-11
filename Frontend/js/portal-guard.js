/**
 * MEDICHAIN Dual-Portal Role Guard & Navigation Splitter
 * Separates MEDICHAIN into:
 *  1) Admin Portal (admin.html, dispatch.html, resources.html)
 *  2) Patient & Doctor Portal (dashboard.html, assistant.html, emergency.html, reports.html)
 */
(function (global) {
    "use strict";

    var ADMIN_PAGES = ["admin.html", "dispatch.html", "resources.html"];
    var CLINICAL_PAGES = ["dashboard.html", "assistant.html", "emergency.html", "reports.html"];

    function getAuthData() {
        try {
            var raw = localStorage.getItem("medichain_auth") || sessionStorage.getItem("medichain_auth");
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }

    function getRoleKey() {
        var auth = getAuthData();
        return auth && auth.roleKey ? String(auth.roleKey).toLowerCase() : "patient";
    }

    function isAdminRole() {
        return getRoleKey() === "admin";
    }

    function getCurrentFileName() {
        var p = (window.location.pathname || "").toLowerCase();
        var parts = p.split("/");
        var file = parts[parts.length - 1] || "dashboard.html";
        return file;
    }

    // Immediate synchronous route guard inside <head>
    (function enforcePortalAccess() {
        var auth = getAuthData();
        if (!auth) return; // Auth check handles missing auth

        var currentFile = getCurrentFileName();
        var admin = isAdminRole();

        if (admin && CLINICAL_PAGES.indexOf(currentFile) !== -1) {
            if (currentFile === "emergency.html") {
                window.location.replace("dispatch.html");
            } else {
                window.location.replace("admin.html");
            }
            return;
        }

        if (!admin && ADMIN_PAGES.indexOf(currentFile) !== -1) {
            window.location.replace("dashboard.html");
        }
    })();

    function buildMenuMarkup(roleKey, currentFile) {
        if (roleKey === "admin") {
            return [
                '<li><a href="admin.html" class="' + (currentFile === "admin.html" ? "active" : "") + '" title="Admin Dashboard"><span class="nav-icon">⚙️</span><span class="nav-text"> Admin Dashboard</span></a></li>',
                '<li><a href="dispatch.html" class="' + (currentFile === "dispatch.html" ? "active" : "") + '" title="Emergency Dispatch"><span class="nav-icon">🚑</span><span class="nav-text"> Emergency Dispatch</span></a></li>',
                '<li><a href="resources.html" class="' + (currentFile === "resources.html" ? "active" : "") + '" title="Hospital Resources"><span class="nav-icon">🏥</span><span class="nav-text"> Hospital Resources</span></a></li>'
            ].join("");
        }

        return [
            '<li><a href="dashboard.html" class="' + (currentFile === "dashboard.html" ? "active" : "") + '" title="Dashboard"><span class="nav-icon">🏠</span><span class="nav-text"> Dashboard</span></a></li>',
            '<li><a href="assistant.html" class="' + (currentFile === "assistant.html" ? "active" : "") + '" title="AI Health Assistant"><span class="nav-icon">🤖</span><span class="nav-text"> AI Health Assistant</span></a></li>',
            '<li><a href="emergency.html" class="' + (currentFile === "emergency.html" ? "active" : "") + '" title="Emergency Coordination"><span class="nav-icon">🚨</span><span class="nav-text"> Emergency Coordination</span></a></li>',
            '<li><a href="reports.html" class="' + (currentFile === "reports.html" ? "active" : "") + '" title="Report Analysis"><span class="nav-icon">📄</span><span class="nav-text"> Report Analysis</span></a></li>'
        ].join("");
    }

    function applyPortalUI() {
        var roleKey = getRoleKey();
        var currentFile = getCurrentFileName();
        var admin = roleKey === "admin";

        // 1. Update sidebar menu cleanly for Admin vs Patient & Doctor
        var sidebarUl = document.querySelector(".sidebar ul");
        if (sidebarUl) {
            sidebarUl.innerHTML = buildMenuMarkup(roleKey, currentFile);
            sidebarUl.querySelectorAll("a.active").forEach(function (a) {
                a.setAttribute("aria-current", "page");
            });
            sidebarUl.querySelectorAll(".nav-icon").forEach(function (el) {
                el.setAttribute("aria-hidden", "true");
            });
        }

        // 2. Update sidebar menu heading label
        var menuHeading = document.querySelector(".sidebar h4");
        if (menuHeading) {
            menuHeading.textContent = admin ? "ADMIN PORTAL" : "PATIENT PORTAL";
        }

        // 3. Remove cross-portal Admin button on Patient Dashboard so only Logout remains
        var adminTopBtn = document.querySelector('header.topbar button[onclick*="admin.html"]');
        if (adminTopBtn && !admin) {
            adminTopBtn.remove();
        }

        // 5. Hide Hospital Resource card from Patient & Doctor Dashboard
        if (!admin && currentFile === "dashboard.html") {
            var resCard = document.getElementById("resources");
            if (resCard) {
                resCard.style.display = "none";
            }
        }
    }

    global.MedichainPortal = {
        getRoleKey: getRoleKey,
        isAdmin: isAdminRole,
        getAuthData: getAuthData
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", applyPortalUI);
    } else {
        applyPortalUI();
    }
})(window);
