import { useEffect, useRef, useState } from "react";
import {
  Activity,
  Bell,
  Boxes,
  ChevronDown,
  ChevronLeft,
  Command,
  FileChartColumn,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Search,
  Settings,
  ShoppingCart,
  Sun,
  Truck,
  Users,
  X,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/useAuth";
import { useTheme } from "../contexts/useTheme";
import { useToast } from "../contexts/useToast";
import { api } from "../services/api";
import { EmptyState, LoadingScreen, Skeleton } from "../components/ui";

const primaryNavigation = [
  { label: "Dashboard", path: "/", icon: LayoutDashboard },
];

const inventoryNavigation = [
  { label: "Products", path: "/products", icon: Package },
  { label: "Inventory", path: "/inventory", icon: Boxes },
  { label: "Stock movements", path: "/movements", icon: Activity },
];

const operationsNavigation = [
  { label: "Suppliers", path: "/suppliers", icon: Truck },
  { label: "Purchase orders", path: "/purchase-orders", icon: ShoppingCart },
];

const reportNavigation = [
  { label: "Reports", path: "/reports", icon: FileChartColumn },
];

function NavigationGroup({ label, items, onNavigate }) {
  return (
    <div className="nav-group">
      <p className="nav-group__label">{label}</p>
      {items.map(({ label: itemLabel, path, icon: Icon }) => (
        <NavLink
          key={path}
          to={path}
          end={path === "/"}
          onClick={onNavigate}
          className={({ isActive }) => `nav-link${isActive ? " nav-link--active" : ""}`}
        >
          <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
          <span>{itemLabel}</span>
        </NavLink>
      ))}
    </div>
  );
}

export function AppShell() {
  const {
    user,
    organizations,
    activeOrganizationId,
    isSwitchingOrganization,
    role,
    switchOrganization,
    logout,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { notify } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const searchInputRef = useRef(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");

  const activeOrganization = organizations.find(
    (organization) => organization.id === activeOrganizationId
  );
  const canManage = role === "owner" || role === "manager";
  const organizationQuery = useQuery({
    queryKey: ["organization", activeOrganizationId],
    queryFn: async () => {
      const { data } = await api.get(`/organizations/${activeOrganizationId}`);
      return data.organization;
    },
    enabled: Boolean(canManage && activeOrganizationId && !isSwitchingOrganization),
  });
  const title = location.pathname === "/"
    ? "Dashboard"
    : location.pathname.split("/").filter(Boolean).at(-1)?.replaceAll("-", " ");
  const allNavigation = [
    ...primaryNavigation,
    ...inventoryNavigation,
    ...operationsNavigation,
    ...reportNavigation,
    ...(canManage
      ? [
          { label: "Team members", path: "/team", icon: Users },
          { label: "Settings", path: "/settings", icon: Settings },
        ]
      : []),
  ];
  const matches = search.trim()
    ? allNavigation.filter((item) =>
        item.label.toLowerCase().includes(search.trim().toLowerCase())
      )
    : [];
  const closeMobile = () => setMobileOpen(false);

  useEffect(() => {
    function handleSearchShortcut(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
        searchInputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", handleSearchShortcut);
    return () => window.removeEventListener("keydown", handleSearchShortcut);
  }, []);

  async function handleOrganizationChange(event) {
    try {
      await switchOrganization(event.target.value);
      notify("Organization switched");
    } catch (error) {
      notify(
        error.response?.data?.error?.message || "Could not switch organization",
        "error"
      );
    }
  }

  async function handleLogout() {
    try {
      await logout();
    } catch {
      notify("Signed out on this device, but server logout could not be confirmed", "error");
    }
  }

  function handleSearchKeyDown(event) {
    if (event.key === "Escape") {
      setSearch("");
      setSearchOpen(false);
    }
    if (event.key === "Enter" && matches.length) {
      navigate(matches[0].path);
      setSearch("");
      setSearchOpen(false);
    }
  }

  if (isSwitchingOrganization) {
    return <LoadingScreen label="Switching organization" />;
  }

  return (
    <div className="app-shell">
      {mobileOpen ? <button className="sidebar-backdrop" onClick={closeMobile} aria-label="Close navigation" /> : null}
      <aside className={`sidebar${collapsed ? " sidebar--collapsed" : ""}${mobileOpen ? " sidebar--mobile-open" : ""}`}>
        <div className="brand-row">
          <NavLink className="brand" to="/" aria-label="SmartStock dashboard">
            <span className="brand__mark"><Boxes size={19} strokeWidth={2.2} /></span>
            {!collapsed ? <span className="brand__name">smart<span>stock</span></span> : null}
          </NavLink>
          <button
            type="button"
            className="icon-button sidebar__collapse"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            <ChevronLeft size={17} />
          </button>
          <button type="button" className="icon-button sidebar__mobile-close" onClick={closeMobile} aria-label="Close navigation">
            <X size={19} />
          </button>
        </div>

        <div className="organization-card">
          <span className="organization-card__avatar">
            {(activeOrganization?.shopName || "S").slice(0, 1).toUpperCase()}
          </span>
          {!collapsed ? (
            <div className="organization-card__details">
              <span className="organization-card__name">{activeOrganization?.shopName || "Your shop"}</span>
              <span className="organization-card__plan">
                {organizationQuery.isError
                  ? "Plan details unavailable"
                  : organizationQuery.isPending && canManage
                    ? <Skeleton width="40px" height={9} />
                    : `${organizationQuery.data?.plan || activeOrganization?.plan || "Free"} plan`}
              </span>
            </div>
          ) : null}
          {!collapsed && organizations.length > 1 ? <ChevronDown className="organization-card__switch" size={15} /> : null}
          {!collapsed && organizations.length > 1 ? (
            <select
              className="organization-card__select"
              value={activeOrganizationId || ""}
              onChange={handleOrganizationChange}
              aria-label="Switch organization"
            >
              {organizations.map((organization) => (
                <option key={organization.id} value={organization.id}>{organization.shopName}</option>
              ))}
            </select>
          ) : null}
          {collapsed && organizations.length > 1 ? (
            <select
              className="organization-card__select organization-card__select--collapsed"
              value={activeOrganizationId || ""}
              onChange={handleOrganizationChange}
              aria-label="Switch organization"
            >
              {organizations.map((organization) => (
                <option key={organization.id} value={organization.id}>{organization.shopName}</option>
              ))}
            </select>
          ) : null}
        </div>

        <nav className="sidebar__nav" aria-label="Main navigation">
          <NavigationGroup label="Workspace" items={primaryNavigation} onNavigate={closeMobile} />
          <NavigationGroup label="Catalog & stock" items={inventoryNavigation} onNavigate={closeMobile} />
          <NavigationGroup label="Operations" items={operationsNavigation} onNavigate={closeMobile} />
          <NavigationGroup label="Insights" items={reportNavigation} onNavigate={closeMobile} />
          {canManage ? (
            <NavigationGroup
              label="Administration"
              items={[
                { label: "Team members", path: "/team", icon: Users },
                { label: "Settings", path: "/settings", icon: Settings },
              ]}
              onNavigate={closeMobile}
            />
          ) : null}
        </nav>

        <div className="sidebar__bottom">
          {!collapsed ? (
            <div className="sidebar-help">
              <div className="sidebar-help__icon"><Command size={17} /></div>
              <div><strong>Need a hand?</strong><span>Help center coming soon</span></div>
            </div>
          ) : null}
          <button type="button" className="profile-button" onClick={() => setProfileOpen((value) => !value)} aria-expanded={profileOpen}>
            <span className="profile-avatar">{user?.name?.slice(0, 1).toUpperCase() || "U"}</span>
            {!collapsed ? (
              <>
                <span className="profile-button__details">
                  <strong>{user?.name}</strong>
                  <span>{role || "Member"}</span>
                </span>
                <ChevronDown size={16} className="profile-button__chevron" />
              </>
            ) : null}
          </button>
          {profileOpen ? (
            <div className="profile-menu">
              <div className="profile-menu__identity">
                <strong>{user?.name}</strong>
                <span>{user?.email}</span>
              </div>
              <button type="button" onClick={toggleTheme}>
                {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
                Switch to {theme === "light" ? "dark" : "light"} mode
              </button>
              <button type="button" onClick={handleLogout}><LogOut size={16} />Sign out</button>
            </div>
          ) : null}
        </div>
      </aside>

      <div className="app-main">
        <header className="topbar">
          <div className="topbar__left">
            <button type="button" className="icon-button topbar__menu" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
              <Menu size={20} />
            </button>
            <div className="breadcrumbs">
              <span>Workspace</span><span className="breadcrumbs__divider">/</span><strong>{title}</strong>
            </div>
          </div>
          <div className="topbar__actions">
            <div className={`search-box${searchOpen ? " search-box--open" : ""}`}>
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                placeholder="Search"
                aria-label="Search workspace sections"
                value={search}
                ref={searchInputRef}
                onFocus={() => setSearchOpen(true)}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={handleSearchKeyDown}
              />
              <kbd>⌘ K</kbd>
              {searchOpen && search ? (
                <div className="search-results">
                  {matches.length ? matches.map((item) => {
                    const Icon = item.icon;
                    return (
                      <NavLink key={item.path} to={item.path} onClick={() => { setSearch(""); setSearchOpen(false); }}>
                        <Icon size={16} /><span>{item.label}</span>
                      </NavLink>
                    );
                  }) : <p>No matching sections</p>}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="icon-button topbar__theme"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
              title={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            >
              {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
            </button>
            <div className="notification-wrap">
              <button
                type="button"
                className="icon-button notification-button"
                onClick={() => setNotificationsOpen((value) => !value)}
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
              >
                <Bell size={18} />
              </button>
              {notificationsOpen ? (
                <div className="notification-popover">
                  <div className="notification-popover__header"><strong>Notifications</strong><span>Coming soon</span></div>
                  <EmptyState icon={Bell} title="Notification center isn't connected" description="This panel does not show live alerts yet." />
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <main className="page-content" id="main-content">
          <Outlet />
          <footer className="app-footer">
            <span>SmartStock</span>
            <span>Catalog and stock tools</span>
          </footer>
        </main>
      </div>
      {searchOpen ? (
        <button
          className="dismiss-layer"
          type="button"
          aria-label="Close search"
          onClick={() => { setSearchOpen(false); setSearch(""); }}
        />
      ) : null}
    </div>
  );
}
