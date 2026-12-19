import type { ReactNode } from 'react';
import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Header,
  HeaderName,
  HeaderNavigation,
  HeaderMenuButton,
  HeaderMenuItem,
  HeaderGlobalBar,
  HeaderGlobalAction,
  SideNav,
  SideNavItems,
  SideNavLink,
  Content,
  Theme,
} from '@carbon/react';
import { UserAvatar, Logout } from '@carbon/icons-react';
import { useAuth } from '../contexts/AuthContext';
import OfflineBanner from './OfflineBanner';
import { canEmail, canSeePapTests, homeRouteFor, isPapExpert } from '../utils/papPermissions';

interface LayoutProps {
  children: ReactNode;
}

/** Format an ISO date string for last-login display */
function formatLastLogin(iso?: string): string | undefined {
  if (!iso) return undefined;
  return new Date(iso).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function Layout({ children }: LayoutProps) {
  const { user, isAuthenticated, logout } = useAuth();
  const navigate = useNavigate();
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  // Phone/tablet navigation (the header nav is hidden below Carbon's 'lg' breakpoint).
  const [sideNavOpen, setSideNavOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!userMenuOpen) return;
    const handler = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [userMenuOpen]);

  const handleLogout = async () => {
    setUserMenuOpen(false);
    await logout();
  };

  const handleChangePassword = () => {
    setUserMenuOpen(false);
    navigate('/change-password');
  };

  const handleEmailSettings = () => {
    setUserMenuOpen(false);
    navigate('/email-settings');
  };

  const lastLoginStr = formatLastLogin(user?.last_login);

  const navItems: Array<{ href: string; label: string }> = [];
  if (isAuthenticated && user) {
    if (isPapExpert(user.role)) {
      navItems.push(
        { href: '/examinations/pap-drafts', label: 'PAP Tests' },
        { href: '/patients', label: 'Patients' }
      );
    } else {
      navItems.push(
        { href: '/dashboard', label: 'Dashboard' },
        { href: '/patients', label: 'Patients' },
        { href: '/examinations', label: 'Exams' }
      );
      if (canSeePapTests(user.role)) {
        navItems.push({ href: '/examinations/pap-drafts', label: 'PAP Tests' });
      }
    }
    if (user.role === 'admin') {
      navItems.push({ href: '/users', label: 'Users' }, { href: '/audit-logs', label: 'Audit Logs' });
    }
  }

  return (
    <Theme theme="white">
      <Header aria-label="AG Forms">
        {navItems.length > 0 && (
          <HeaderMenuButton
            aria-label={sideNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
            isCollapsible
            isActive={sideNavOpen}
            onClick={() => setSideNavOpen((prev) => !prev)}
          />
        )}
        <HeaderName href={user ? homeRouteFor(user.role) : '/'} prefix="">
          AG Forms
        </HeaderName>
        
        {isAuthenticated && user && (
          <HeaderNavigation aria-label="Main Navigation">
            {isPapExpert(user.role) ? (
              <>
                <HeaderMenuItem href="/examinations/pap-drafts">PAP Tests</HeaderMenuItem>
                <HeaderMenuItem href="/patients">Patients</HeaderMenuItem>
              </>
            ) : (
              <>
                <HeaderMenuItem href="/dashboard">Dashboard</HeaderMenuItem>
                <HeaderMenuItem href="/patients">Patients</HeaderMenuItem>
                <HeaderMenuItem href="/examinations">Exams</HeaderMenuItem>
                {canSeePapTests(user.role) && (
                  <HeaderMenuItem href="/examinations/pap-drafts">PAP Tests</HeaderMenuItem>
                )}
              </>
            )}
            {/* TASK-011: Admin-only Users link */}
            {user.role === 'admin' && (
              <HeaderMenuItem href="/users">Users</HeaderMenuItem>
            )}
            {/* TASK-011 + TASK-023: Admin-only Audit Logs */}
            {user.role === 'admin' && (
              <HeaderMenuItem href="/audit-logs">Audit Logs</HeaderMenuItem>
            )}
          </HeaderNavigation>
        )}

        <HeaderGlobalBar>
          {isAuthenticated && user && (
            <>
              {/* User avatar with dropdown */}
              <div ref={userMenuRef} style={{ position: 'relative' }}>
                <HeaderGlobalAction
                  aria-label={lastLoginStr
                    ? `${user.full_name || user.username} (${user.role}) — Last login: ${lastLoginStr}`
                    : `${user.full_name || user.username} (${user.role})`}
                  tooltipAlignment="end"
                  onClick={() => setUserMenuOpen((prev) => !prev)}
                >
                  <UserAvatar size={20} />
                </HeaderGlobalAction>

                  {userMenuOpen && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '3rem',
                      right: 0,
                      background: '#ffffff',
                      border: '1px solid #e0e0e0',
                      boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                      zIndex: 9999,
                      minWidth: '200px',
                    }}
                  >
                    <div
                      style={{ padding: '0.75rem 1rem', borderBottom: '1px solid #e0e0e0', fontSize: '0.875rem', color: '#525252' }}
                    >
                      <strong>{user.full_name || user.username}</strong>
                      <div style={{ fontSize: '0.75rem' }}>{user.role}</div>
                      {lastLoginStr && (
                        <div style={{ fontSize: '0.75rem', marginTop: '0.25rem' }}>
                          Last login: {lastLoginStr}
                        </div>
                      )}
                    </div>
                    {canEmail(user.role) && (
                      <button
                        style={{
                          display: 'block',
                          width: '100%',
                          padding: '0.75rem 1rem',
                          textAlign: 'left',
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          fontSize: '0.875rem',
                          color: '#161616',
                        }}
                        onClick={handleEmailSettings}
                        onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = '#f4f4f4'; }}
                        onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'none'; }}
                      >
                        Email Settings
                      </button>
                    )}
                    <button
                      style={{
                        display: 'block',
                        width: '100%',
                        padding: '0.75rem 1rem',
                        textAlign: 'left',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: '0.875rem',
                        color: '#161616',
                      }}
                      onClick={handleChangePassword}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = '#f4f4f4'; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = 'none'; }}
                    >
                      Change Password
                    </button>
                  </div>
                )}
              </div>

              <HeaderGlobalAction
                aria-label="Logout"
                tooltipAlignment="end"
                onClick={handleLogout}
              >
                <Logout size={20} />
              </HeaderGlobalAction>
            </>
          )}
        </HeaderGlobalBar>
      </Header>

      {navItems.length > 0 && (
        <SideNav
          aria-label="Side navigation"
          isChildOfHeader
          expanded={sideNavOpen}
          onOverlayClick={() => setSideNavOpen(false)}
          onSideNavBlur={() => setSideNavOpen(false)}
        >
          <SideNavItems>
            {navItems.map((item) => (
              <SideNavLink key={item.href} href={item.href}>
                {item.label}
              </SideNavLink>
            ))}
          </SideNavItems>
        </SideNav>
      )}

      <Content>
        <OfflineBanner />
        {children}
      </Content>
    </Theme>
  );
}

// Made with Bob
