import { User, Menu, X, Bell } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import {
  useState,
  useEffect,
  useCallback,
  type RefObject,
  type PointerEventHandler,
} from "react";
import { useAuth } from "@/app/views/auth";
import { api, unwrapListResponse } from "@/app/views/api";
import { ThemeToggle } from "@components/ThemeToggle";

interface TopBarProps {
  isMenuOpen: boolean;
  setIsMenuOpen: (open: boolean) => void;
  containerRef?: RefObject<HTMLDivElement | null>;
  toggleButtonRef?: RefObject<HTMLButtonElement | null>;
  onPointerEnter?: PointerEventHandler<HTMLDivElement>;
  onPointerLeave?: PointerEventHandler<HTMLDivElement>;
}

export function TopBar({
  isMenuOpen,
  setIsMenuOpen,
  containerRef,
  toggleButtonRef,
  onPointerEnter,
  onPointerLeave,
}: TopBarProps) {
  const { isLoggedIn, session } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);
  const location = useLocation();

  const closeMenu = () => setIsMenuOpen(false);

  const fetchUnread = useCallback(() => {
    if (isLoggedIn && session?.userId) {
      api.get('/notifications', { params: { userId: session.userId, isRead: false } })
        .then(res => {
          const count = unwrapListResponse(res).total;
          setUnreadCount(count);
        })
        .catch(console.error);
    }
  }, [isLoggedIn, session?.userId]);

  useEffect(() => {
    fetchUnread();
  }, [fetchUnread, location.pathname]);

  useEffect(() => {
    window.addEventListener('notificationsUpdated', fetchUnread);
    return () => window.removeEventListener('notificationsUpdated', fetchUnread);
  }, [fetchUnread]);

  return (
    <div
      ref={containerRef}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className="bg-brand-primary text-white py-3 px-4 md:px-8 sticky top-0 left-0 right-0 z-50 shadow-md"
    >
      <div className="max-w-6xl mx-auto flex justify-between items-center">
        <div className="flex items-center gap-4">
          {/* Hamburger Menu */}
          <button
            ref={toggleButtonRef}
            type="button"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            className="hover:bg-white/10 p-2 rounded transition-colors"
            aria-label="Menu"
            aria-expanded={isMenuOpen}
            aria-controls="mega-menu"
          >
            {isMenuOpen ? (
              <X className="w-6 h-6" />
            ) : (
              <Menu className="w-6 h-6" />
            )}
          </button>

          {/* Logo */}
          <Link to="/" onClick={closeMenu} className="favi-alum">
            <div className="flex items-center gap-2">
              <img
                src="/images/alumni-logo.jpg"
                alt="Alumni"
                className="h-8 w-8 object-contain rounded"
              />
              <span className="font-semibold hidden sm:inline">
                USJ-R SEA Alumni
              </span>
            </div>
          </Link>
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          {/* Theme Toggle */}
          <ThemeToggle variant="topbar" />
          {/* Notifications */}
          {isLoggedIn && (
            <Link
              to="/notifications"
              onClick={closeMenu}
              className="relative flex items-center justify-center hover:text-brand-accent transition-colors"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full min-w-[16px] text-center">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </Link>
          )}
          {/* Login/Profile */}
          <Link
            to={isLoggedIn ? "/profile" : "/login"}
            onClick={closeMenu}
            className="flex items-center gap-2 hover:text-brand-accent transition-colors"
          >
            <User className="w-4 h-4" />
            <span className="hidden sm:inline">
              {isLoggedIn ? "Profile" : "Login"}
            </span>
          </Link>
        </div>
      </div>
    </div>
  );
}