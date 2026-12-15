import { LogOut, Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent, PointerEvent, ReactNode } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { canShowNavItem } from "../auth/permissions";
import { navigationItems } from "../config/navigation";
import { useDashboardMessageCount } from "../messages/DashboardMessageCountContext";

function MobileNavigation({ children }: { children: ReactNode }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    if (dialogRef.current?.open) dialogRef.current.close();
  }, [pathname]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;

    const desktop = window.matchMedia("(min-width: 900px)");
    const close = () => dialog.close();
    dialog.showModal();
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, [open]);

  return (
    <>
      <button
        className="icon-button mobile-navigation-trigger"
        type="button"
        aria-label="Menü öffnen"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="mobile-navigation"
        onClick={() => setOpen(true)}
      >
        <Menu aria-hidden="true" size={20} />
        <span>Menü</span>
      </button>
      <dialog
        id="mobile-navigation"
        className="mobile-navigation"
        ref={dialogRef}
        aria-label="Hauptnavigation"
        onClose={() => setOpen(false)}
        onClick={(event) => {
          const link = event.target instanceof Element && event.target.closest("a");
          if (event.target === event.currentTarget || link) {
            event.currentTarget.close();
          }
        }}
      >
        <div className="mobile-navigation-panel">
          <div className="sidebar-brand-header">
            <div className="brand-block">
              <img src="/beg-sidebar-logo.svg" alt="BEG Logo" width={38} height={38} />
              <span className="brand-name">Kalender Baustellen</span>
            </div>
            <button type="button" aria-label="Menü schließen" onClick={() => dialogRef.current?.close()}>
              <X aria-hidden="true" size={22} />
            </button>
          </div>
          {open && children}
        </div>
      </dialog>
    </>
  );
}

export function AppShell() {
  const { user, logout } = useAuth();
  const { count: dashboardMessageCount } = useDashboardMessageCount();
  const { pathname } = useLocation();
  const [sidebarMode, setSidebarMode] = useState<"collapsed" | "pointer" | "keyboard">("collapsed");
  const lastSidebarInputRef = useRef<"pointer" | "keyboard">("pointer");
  const visibleItems = navigationItems.filter((item) => user && canShowNavItem(user, item));
  const normalizedPathname = pathname.replace(/\/+$/, "") || "/";
  const isMobileDetailRoute = normalizedPathname.startsWith("/me/") && normalizedPathname !== "/me/assignments";

  function handleSidebarPointerEnter() {
    lastSidebarInputRef.current = "pointer";
    setSidebarMode("pointer");
  }

  function handleSidebarPointerDown() {
    lastSidebarInputRef.current = "pointer";
  }

  function handleSidebarPointerLeave(event: PointerEvent<HTMLElement>) {
    setSidebarMode("collapsed");

    const activeElement = document.activeElement;
    if (
      lastSidebarInputRef.current === "pointer" &&
      activeElement instanceof HTMLElement &&
      event.currentTarget.contains(activeElement)
    ) {
      activeElement.blur();
    }
  }

  function handleSidebarKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Tab") {
      lastSidebarInputRef.current = "keyboard";
      setSidebarMode("keyboard");
    }
  }

  function handleSidebarFocus(event: FocusEvent<HTMLElement>) {
    if (lastSidebarInputRef.current === "keyboard" || !event.currentTarget.matches(":hover")) {
      setSidebarMode("keyboard");
    }
  }

  function handleSidebarBlur(event: FocusEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setSidebarMode("collapsed");
    }
  }

  const sidebarClassName = [
    "sidebar",
    sidebarMode === "pointer" ? "is-pointer-expanded" : "",
    sidebarMode === "keyboard" ? "is-keyboard-expanded" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const appShellClassName = [
    "app-shell",
    user?.role === "monteur" ? "is-mobile-workspace" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const navigation = (
    <nav className="nav-list">
      {visibleItems.map((item) => {
        const Icon = item.icon;
        const showDashboardMessageBadge = item.path === "/" && dashboardMessageCount > 0;
        return (
          <NavLink key={item.path} to={item.path} end={item.path === "/"}>
            <Icon aria-hidden="true" size={20} />
            {showDashboardMessageBadge ? (
              <span className="nav-notification-badge" aria-label={`${dashboardMessageCount} offene Meldungen`}>
                {dashboardMessageCount}
              </span>
            ) : null}
            <span className="nav-label">{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <div className={appShellClassName}>
      <aside
        className={sidebarClassName}
        aria-label="Hauptnavigation"
        onBlur={handleSidebarBlur}
        onFocus={handleSidebarFocus}
        onKeyDown={handleSidebarKeyDown}
        onPointerDown={handleSidebarPointerDown}
        onPointerEnter={handleSidebarPointerEnter}
        onPointerLeave={handleSidebarPointerLeave}
      >
        <div className="sidebar-brand-header">
          <div className="brand-block">
            <span className="brand-mark brand-logo-mark">
              <img src="/beg-sidebar-logo.svg" alt="BEG Logo" width={38} height={38} />
            </span>
            <div className="brand-copy">
              <p className="brand-name">Kalender Baustellen</p>
              <p className="brand-subtitle">Einsatzplanung</p>
            </div>
          </div>
        </div>

        {navigation}
        <button
          type="button"
          className="sidebar-logout-button"
          title="Abmelden"
          aria-label="Abmelden"
          onClick={() => void logout()}
        >
          <LogOut aria-hidden="true" size={18} />
          <span className="sidebar-logout-label">Abmelden</span>
        </button>
      </aside>

      <div className="app-main">
        {user && !isMobileDetailRoute ? (
          <div className="mobile-appshell-actions" aria-label="Mobile App-Aktionen">
            {user.role !== "monteur" && visibleItems.length > 0 ? (
              <MobileNavigation>{navigation}</MobileNavigation>
            ) : null}
            <span className="mobile-appshell-user">Angemeldet als {user.display_name}</span>
            {user.role !== "monteur" ? (
              <button className="icon-button" type="button" onClick={() => void logout()}>
                <LogOut aria-hidden="true" size={17} />
                <span>Abmelden</span>
              </button>
            ) : null}
          </div>
        ) : null}

        <main className="content-area">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
