import React, { useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  CheckSquare,
  ClipboardList,
  FileQuestion,
  FileUp,
  Flag,
  FolderTree,
  History,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  TrendingUp,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { OfflineIndicator } from '@/components/ui/OfflineIndicator';
import { PWAInstallButton } from '@/components/ui/PWAInstallButton';
import { ThemeToggle } from '@/components/ui/ThemeToggle';

const ADMIN_NAV = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/admin/courses', label: 'Courses & Taxonomy', icon: FolderTree },
  { to: '/admin/images', label: 'Image Repository', icon: ImageIcon },
  { to: '/admin/imports', label: 'Document Imports', icon: FileUp },
  { to: '/admin/verify', label: 'Verification', icon: CheckSquare },
  { to: '/admin/questions', label: 'Question Bank', icon: FileQuestion },
  { to: '/admin/assessments', label: 'Assessments', icon: ClipboardList },
  { to: '/admin/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/admin/disputes', label: 'Disputes & Issues', icon: Flag },
  { to: '/admin/users', label: 'Users & Enrolment', icon: Users },
  { to: '/admin/audit', label: 'Audit Log', icon: History },
];

const STUDENT_NAV = [
  { to: '/student/courses', label: 'Courses', icon: BookOpen },
  { to: '/student/progress', label: 'Progress', icon: TrendingUp },
  { to: '/student/profile', label: 'Profile', icon: User },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { profile, logout } = useAuth();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isStaff = profile?.role === 'superadmin' || profile?.role === 'admin' || profile?.role === 'reviewer';
  const inExamRunner = location.pathname.startsWith('/student/exams/');
  const inAdminArea = isStaff && location.pathname.startsWith('/admin');

  if (inExamRunner) {
    return (
      <div className="min-h-screen bg-[var(--bg-paper)] text-[var(--ink)]">
        <OfflineIndicator />
        {children}
      </div>
    );
  }

  if (inAdminArea) {
    const activeItem = ADMIN_NAV.find((n) => location.pathname.startsWith(n.to));

    return (
      <div className="min-h-screen flex bg-[var(--bg-paper)] text-[var(--ink)]">
        {/* Desktop Sidebar */}
        <aside
          className={`hidden md:flex flex-col border-r border-[var(--border)] bg-[var(--bg-surface)] transition-all duration-200 ${
            collapsed ? 'w-[72px]' : 'w-64'
          } shrink-0`}
        >
          <div className="h-16 px-4 border-b border-[var(--border)] flex items-center justify-between gap-2">
            {!collapsed && (
              <Link to="/admin/dashboard" className="font-display text-xl text-[var(--ink)] whitespace-nowrap">
                Loom Academia
              </Link>
            )}
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="h-9 w-9 inline-flex items-center justify-center rounded-[6px] text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]"
            >
              {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
          </div>

          <nav className="flex-1 p-3 space-y-1">
            {ADMIN_NAV.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2.5 rounded-[6px] text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[var(--navy)] text-white'
                        : 'text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)]'
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                  {!collapsed && <span>{item.label}</span>}
                </NavLink>
              );
            })}
          </nav>

          <div className="p-3 border-t border-[var(--border)] space-y-1">
            <Link
              to="/student/courses"
              className="flex items-center gap-3 px-3 py-2 rounded-[6px] text-xs font-medium text-[var(--ink-muted)] hover:text-[var(--ink)] hover:bg-[var(--bg-subtle)] whitespace-nowrap"
            >
              <BookOpen className="w-4 h-4 shrink-0" strokeWidth={1.5} />
              {!collapsed && <span>Student View</span>}
            </Link>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <div className="w-64 bg-[var(--bg-surface)] border-r border-[var(--border)] p-4 flex flex-col">
              <div className="flex items-center justify-between pb-4 border-b border-[var(--border)]">
                <span className="font-display text-xl">Loom Academia</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation"
                  className="h-9 w-9 inline-flex items-center justify-center rounded-[6px]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="flex-1 py-4 space-y-1">
                {ADMIN_NAV.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileMenuOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-3 py-2.5 rounded-[6px] text-sm font-medium ${
                          isActive ? 'bg-[var(--navy)] text-white' : 'text-[var(--ink-muted)]'
                        }`
                      }
                    >
                      <Icon className="w-4 h-4" strokeWidth={1.5} />
                      <span>{item.label}</span>
                    </NavLink>
                  );
                })}
              </nav>
            </div>
            <div className="flex-1 bg-black/40" onClick={() => setMobileMenuOpen(false)} />
          </div>
        )}

        <div className="flex-1 min-w-0 flex flex-col">
          <header className="h-16 px-4 sm:px-6 border-b border-[var(--border)] bg-[var(--bg-surface)] flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation"
                className="md:hidden h-10 w-10 inline-flex items-center justify-center rounded-[6px] border border-[var(--border)]"
              >
                <Menu className="w-4 h-4" />
              </button>
              <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm truncate">
                <span className="text-[var(--ink-muted)]">Admin</span>
                <span aria-hidden="true" className="text-[var(--ink-muted)]">/</span>
                <span className="font-medium text-[var(--ink)] truncate">
                  {activeItem?.label ?? 'Workspace'}
                </span>
              </nav>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden sm:inline text-xs text-[var(--ink-muted)]">
                {profile?.displayName} · <span className="capitalize">{profile?.role}</span>
              </span>
              <PWAInstallButton compact />
              <ThemeToggle />
              <button
                type="button"
                onClick={() => void logout()}
                aria-label="Sign out"
                className="h-10 px-3 inline-flex items-center gap-2 rounded-[6px] border border-[var(--border)] text-sm text-[var(--ink)] hover:border-[var(--gold)] whitespace-nowrap"
              >
                <LogOut className="w-4 h-4" strokeWidth={1.5} />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          </header>

          <OfflineIndicator />
          <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">{children}</main>
        </div>
      </div>
    );
  }

  // Student Top Bar (3-zone contract on desktop) + Bottom Tab Bar on mobile
  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-paper)] text-[var(--ink)] pb-16 md:pb-0">
      <header className="h-16 px-4 sm:px-8 border-b border-[var(--border)] bg-[var(--bg-surface)] flex items-center justify-between gap-8">
        <Link
          to="/student/courses"
          className="font-display text-xl sm:text-2xl text-[var(--ink)] whitespace-nowrap shrink-0"
        >
          Loom Academia
        </Link>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {STUDENT_NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-[var(--gold)] text-[var(--ink)]'
                    : 'border-transparent text-[var(--ink-muted)] hover:text-[var(--ink)]'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
          {isStaff && (
            <Link
              to="/admin/dashboard"
              className="py-1 border-b-2 border-transparent text-[var(--navy)] dark:text-[var(--gold)] hover:underline whitespace-nowrap shrink-0"
            >
              Admin Workspace
            </Link>
          )}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton compact />
          <ThemeToggle />
          <button
            type="button"
            onClick={() => void logout()}
            className="h-10 px-4 inline-flex items-center gap-2 rounded-[6px] bg-[var(--navy)] text-white text-sm font-medium hover:bg-[var(--navy-hover)] whitespace-nowrap shrink-0"
          >
            <LogOut className="w-4 h-4" strokeWidth={1.5} />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      <OfflineIndicator />
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">{children}</main>

      {/* Mobile Bottom Tab Bar (<= 56px height) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 h-14 bg-[var(--bg-surface)] border-t border-[var(--border)] flex items-center justify-around z-40"
      >
        {STUDENT_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-0.5 px-4 py-1 text-xs font-medium ${
                  isActive ? 'text-[var(--navy)] dark:text-[var(--gold)]' : 'text-[var(--ink-muted)]'
                }`
              }
            >
              <Icon className="w-4 h-4" strokeWidth={1.5} />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
        {isStaff && (
          <Link
            to="/admin/dashboard"
            className="flex flex-col items-center justify-center gap-0.5 px-4 py-1 text-xs font-medium text-[var(--ink-muted)]"
          >
            <LayoutDashboard className="w-4 h-4" strokeWidth={1.5} />
            <span>Admin</span>
          </Link>
        )}
      </nav>
    </div>
  );
}
