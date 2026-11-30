import { useState, useEffect, useRef } from 'react';
import { Outlet, Link, useLocation, Navigate } from 'react-router-dom';
import { LogOut, LayoutDashboard, Users, FileText, ChevronLeft, CreditCard, Calendar, Clock, Loader2, Menu, X } from 'lucide-react';
import ScrollToTop from '../ScrollToTop';
import { api } from '@/app/views/api';
import { adminLoaders, prefetchAdminRoutes } from '@/app/AppRoutes';
import { clearAllAdminFilters } from '@components/admin/adminFilterStorage';


import { formatDate } from '@/app/views/formatters';

function AdminClock() {
    const [currentTime, setCurrentTime] = useState<Date | null>(null);
    const [timeSource, setTimeSource] = useState<string>('System Time');

    useEffect(() => {
        let timer: ReturnType<typeof setInterval> | null = null;
        const syncTime = async () => {
            try {
                const res = await api.get('/server-time');
                const serverTime = new Date(res.data.currentTime);
                const receivedAt = Date.now();
                setTimeSource(res.data.source || 'Database Time');

                if (timer) clearInterval(timer);

                const update = () => {
                    const elapsed = Date.now() - receivedAt;
                    setCurrentTime(new Date(serverTime.getTime() + elapsed));
                };

                update();
                timer = setInterval(update, 1000);
            } catch (err) {
                console.error("Failed to sync server time, falling back to System Time", err);
                setTimeSource('System Time');
                if (timer) clearInterval(timer);

                const update = () => {
                    setCurrentTime(new Date());
                };
                update();
                timer = setInterval(update, 1000);
            }
        };

        syncTime();
        const syncTimer = setInterval(syncTime, 10 * 60 * 1000);

        return () => {
            if (timer) clearInterval(timer);
            if (syncTimer) clearInterval(syncTimer);
        };
    }, []);

    const formatTime = (date: Date | null) => {
        if (!date) return 'Loading...';
        return formatDate(date, 'full') + ' ' + date.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
    };

    return (
        <div className="flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm text-gray-700 font-medium bg-gray-50 px-2.5 sm:px-3 py-1.5 rounded-lg border border-gray-100 shadow-xs tabular-nums min-w-0">
            <Clock size={16} className="shrink-0" />
            <span className="truncate"><span className="hidden sm:inline">Time: </span>{formatTime(currentTime)}</span>
            <span className="hidden md:inline-flex shrink-0 text-xs text-brand-primary/80 bg-brand-primary/10 px-2 py-0.5 rounded-md ml-1 font-semibold">{timeSource}</span>
        </div>
    );
}

export function AdminLayout() {
    const location = useLocation();
    const scrollRef = useRef<HTMLDivElement>(null);

    const [username, setUsername] = useState<string>('Administrator');
    const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
    const [isDrawerMode, setIsDrawerMode] = useState<boolean>(() =>
        typeof window !== 'undefined' ? window.matchMedia('(max-width: 1279px), (orientation: portrait)').matches : false
    );
    const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        const mediaQuery = window.matchMedia('(max-width: 1279px), (orientation: portrait)');
        const updateMode = () => {
            setIsDrawerMode(mediaQuery.matches);
            if (!mediaQuery.matches) {
                setIsSidebarOpen(false);
            }
        };
        updateMode();
        mediaQuery.addEventListener('change', updateMode);
        return () => mediaQuery.removeEventListener('change', updateMode);
    }, []);

    useEffect(() => {
        let isMounted = true;
        const checkAuth = async () => {
            try {
                const res = await api.get('/auth/admin/me');
                if (isMounted) {
                    if (res.data?.admin?.username) {
                        setUsername(res.data.admin.username);
                    }
                    setIsAuthenticated(true);
                }
            } catch {
                if (isMounted) {
                    setIsAuthenticated(false);
                }
            }
        };

        checkAuth();
        return () => {
            isMounted = false;
        };
    }, []);

    const avatarLetter = username.charAt(0).toUpperCase();

    const scrollToTop = () => {
        if (scrollRef.current) {
            scrollRef.current.scrollTo({ top: 0, behavior: 'smooth' });
        }
    };

    useEffect(() => {
        scrollToTop();
        setIsSidebarOpen(false);
    }, [location.pathname]);

    useEffect(() => {
        if (!isDrawerMode || !isSidebarOpen) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                setIsSidebarOpen(false);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isDrawerMode, isSidebarOpen]);

    // Idle-prefetch all admin page chunks after layout mounts to eliminate transition delays
    useEffect(() => {
        if ('requestIdleCallback' in window) {
            (window as unknown as { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(() => {
                prefetchAdminRoutes();
            });
        } else {
            const timer = setTimeout(prefetchAdminRoutes, 1500);
            return () => clearTimeout(timer);
        }
    }, []);

    const handleLogout = async () => {
        clearAllAdminFilters();
        try {
            await api.post('/auth/admin/logout');
        } catch {
            // Hard redirect to clear session even if logout API fails
        }
        window.location.href = '/admin/login'; // Hard redirect to clear session completely
    };

    if (isAuthenticated === null) {
        return <div className="flex h-screen items-center justify-center"><Loader2 className="animate-spin text-brand-primary h-8 w-8" /></div>;
    }

    if (!isAuthenticated) {
        return <Navigate to="/admin/login" replace />;
    }

    const navItems = [
        { path: '/admin', label: 'Dashboard', icon: LayoutDashboard },
        { path: '/admin/users', label: 'User Management', icon: Users },
        { path: '/admin/bulletins', label: 'Bulletin Management', icon: FileText },
        { path: '/admin/events', label: 'Event Management', icon: Calendar },
        { path: '/admin/donations', label: 'Donations Tracking', icon: CreditCard },
    ];

    return (
        <div className="flex h-screen bg-gray-100 overflow-hidden font-sans">
            {isDrawerMode && isSidebarOpen && (
                <div
                    data-testid="admin-sidebar-backdrop"
                    className="fixed inset-0 bg-black/50 z-30 transition-opacity"
                    onClick={() => setIsSidebarOpen(false)}
                    aria-hidden="true"
                />
            )}

            {/* Sidebar */}
            <aside
                id="admin-sidebar"
                aria-hidden={isDrawerMode && !isSidebarOpen ? true : undefined}
                className={isDrawerMode
                    ? `fixed inset-y-0 left-0 w-64 max-w-[85vw] bg-brand-primary text-white flex flex-col shadow-xl z-40 transition-transform duration-300 ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full pointer-events-none invisible'}`
                    : 'relative w-64 bg-brand-primary text-white flex flex-col shadow-xl z-10 shrink-0 transition-all duration-300'
                }
            >
                <div className="h-16 flex items-center justify-between gap-2 px-6 border-b border-white/20">
                    <div className="flex items-center gap-2 min-w-0">
                        <img
                            src="/images/alumni-logo.jpg"
                            alt="Alumni"
                            className="h-8 w-8 object-contain rounded shrink-0"
                        />
                        <span className="text-xl font-bold tracking-tight truncate">Alumni Admin</span>
                    </div>
                    {isDrawerMode && (
                        <button
                            type="button"
                            onClick={() => setIsSidebarOpen(false)}
                            aria-label="Close navigation menu"
                            className="p-1.5 rounded-lg text-white/80 hover:bg-white/10 hover:text-white transition-colors shrink-0"
                        >
                            <X size={20} />
                        </button>
                    )}
                </div>

                <nav className="flex-1 py-6 px-3 space-y-2 overflow-y-auto">
                    {navItems.map((item) => {
                        const Icon = item.icon;
                        const isActive = location.pathname === item.path || (item.path !== '/admin' && location.pathname.startsWith(item.path));

                        return (
                            <Link
                                key={item.path}
                                to={item.path}
                                onClick={() => isDrawerMode && setIsSidebarOpen(false)}
                                className={`flex items-center gap-3 px-4 py-3 rounded-lg transition-colors ${isActive
                                    ? 'bg-white/20 font-medium'
                                    : 'text-white/80 hover:bg-white/10 hover:text-white'
                                    }`}
                                onMouseEnter={() => {
                                    if (adminLoaders[item.path]) {
                                        adminLoaders[item.path]().catch(() => {});
                                    }
                                }}
                                onFocus={() => {
                                    if (adminLoaders[item.path]) {
                                        adminLoaders[item.path]().catch(() => {});
                                    }
                                }}
                            >
                                <Icon size={20} />
                                <span>{item.label}</span>
                            </Link>
                        );
                    })}
                </nav>

                <div className="p-4 border-t border-white/20 space-y-2">
                    <Link
                        to="/"
                        onClick={() => isDrawerMode && setIsSidebarOpen(false)}
                        className="flex items-center gap-3 px-4 py-3 rounded-lg text-white/80 hover:bg-white/10 hover:text-white transition-colors"
                    >
                        <ChevronLeft size={20} />
                        <span>Return to Site</span>
                    </Link>
                    <button
                        onClick={handleLogout}
                        className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-white/80 hover:bg-red-500/80 hover:text-white transition-colors"
                    >
                        <LogOut size={20} />
                        <span>Logout</span>
                    </button>
                </div>
            </aside>

            {/* Main Content Area */}
            <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
                {/* Topbar */}
                <header className="min-h-16 bg-white shadow-sm flex items-center justify-between gap-3 px-4 lg:px-6 xl:px-8 py-2 z-10 shrink-0">
                    <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                        {isDrawerMode && (
                            <button
                                type="button"
                                data-testid="admin-sidebar-toggle"
                                onClick={() => setIsSidebarOpen(prev => !prev)}
                                aria-label={isSidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
                                aria-expanded={isSidebarOpen}
                                aria-controls="admin-sidebar"
                                className="p-2 -ml-1 rounded-lg text-gray-700 hover:bg-gray-100 hover:text-brand-primary transition-colors shrink-0"
                            >
                                <Menu size={20} />
                            </button>
                        )}
                        <AdminClock />
                    </div>
                    <div className="flex items-center gap-4 shrink-0">
                        <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-full bg-gray-200 flex items-center justify-center text-brand-primary font-bold shrink-0">
                                {avatarLetter}
                            </div>
                            <span className="hidden sm:inline max-w-[160px] truncate text-sm font-medium text-gray-700">{username}</span>
                        </div>
                    </div>
                </header>

                {/* Scrollable Content */}
                <div
                    ref={scrollRef}
                    className="flex-1 overflow-auto bg-gray-50/50 p-4 lg:p-6 xl:p-8 relative scroll-smooth"
                >
                    <div className="@container mx-auto max-w-7xl">
                        <Outlet />
                    </div>

                    {/* Scroll to Top Component (handles routing scroll + button for this ref) */}
                    <ScrollToTop scrollContainerRef={scrollRef} />
                </div>
            </main>
        </div>
    );
}
