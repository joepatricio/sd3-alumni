import {
    useState,
    useEffect,
    useCallback,
    useRef,
    type ReactNode,
    type PointerEvent as ReactPointerEvent,
    lazy,
    Suspense,
} from 'react';
import { TopBar } from './TopBar';
import { Navbar } from './Navbar';
import { Outlet, useLocation } from 'react-router-dom';
import {
    createHoverCloseController,
    shouldCloseOnFocusIn,
    shouldCloseOnOutsidePointerDown,
    shouldScheduleHoverClose,
    type HoverCloseController,
} from './menuAutoClose';

const MegaMenu = lazy(() => import('./MegaMenu').then(m => ({ default: m.MegaMenu })));
const Footer = lazy(() => import('./Footer').then(m => ({ default: m.Footer })));

interface LayoutProps {
    children?: ReactNode;
}

export function MainLayout({ children }: LayoutProps) {
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const location = useLocation();

    const topBarRef = useRef<HTMLDivElement>(null);
    const menuToggleRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const backdropRef = useRef<HTMLDivElement>(null);
    const hoverControllerRef = useRef<HoverCloseController | null>(null);

    const getHoverController = useCallback(() => {
        if (!hoverControllerRef.current) {
            hoverControllerRef.current = createHoverCloseController(() => {
                setIsMenuOpen(false);
            });
        }
        return hoverControllerRef.current;
    }, []);

    const closeMenu = useCallback(() => {
        hoverControllerRef.current?.cancel();
        setIsMenuOpen(false);
    }, []);

    const handleMenuOpenChange = useCallback((open: boolean) => {
        hoverControllerRef.current?.cancel();
        setIsMenuOpen(open);
    }, []);

    const handleSafeAreaPointerEnter = useCallback((event: ReactPointerEvent<HTMLElement>) => {
        if (event.pointerType === 'mouse') {
            hoverControllerRef.current?.cancel();
        }
    }, []);

    const handleSafeAreaPointerLeave = useCallback((event: ReactPointerEvent<HTMLElement>) => {
        if (!isMenuOpen) return;
        if (
            shouldScheduleHoverClose(event.pointerType, event.relatedTarget, [
                topBarRef.current,
                menuRef.current,
            ])
        ) {
            getHoverController().schedule();
        }
    }, [isMenuOpen, getHoverController]);

    const handleMenuMounted = useCallback(() => {
        if (menuRef.current?.matches?.(':hover')) {
            hoverControllerRef.current?.cancel();
        }
    }, []);

    // Auto-close on any route/location change (including redirects and browser navigation)
    useEffect(() => {
        closeMenu();
    }, [location.pathname, location.search, location.hash, location.key, closeMenu]);

    // Dismiss on Escape, outside clicks/taps, focus leaving navigation, or tab hide
    useEffect(() => {
        if (!isMenuOpen) {
            hoverControllerRef.current?.cancel();
            return;
        }

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                const focusWasInMenu = Boolean(
                    menuRef.current &&
                    document.activeElement &&
                    menuRef.current.contains(document.activeElement),
                );
                closeMenu();
                if (focusWasInMenu) {
                    menuToggleRef.current?.focus();
                }
            }
        };

        const handlePointerDown = (event: PointerEvent) => {
            if (
                shouldCloseOnOutsidePointerDown(event.target, {
                    menu: menuRef.current,
                    toggleButton: menuToggleRef.current,
                    backdrop: backdropRef.current,
                })
            ) {
                closeMenu();
            }
        };

        const handleFocusIn = (event: FocusEvent) => {
            if (shouldCloseOnFocusIn(event.target, [topBarRef.current, menuRef.current])) {
                closeMenu();
            }
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'hidden') {
                closeMenu();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('focusin', handleFocusIn);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('focusin', handleFocusIn);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            hoverControllerRef.current?.cancel();
        };
    }, [isMenuOpen, closeMenu]);

    return (
        <div className="min-h-[100dvh] bg-gray-50 flex flex-col gap-10">
            <main className="flex-grow">
                <TopBar
                    isMenuOpen={isMenuOpen}
                    setIsMenuOpen={handleMenuOpenChange}
                    containerRef={topBarRef}
                    toggleButtonRef={menuToggleRef}
                    onPointerEnter={handleSafeAreaPointerEnter}
                    onPointerLeave={handleSafeAreaPointerLeave}
                />
                <Suspense fallback={null}>
                    <MegaMenu
                        isOpen={isMenuOpen}
                        onClose={closeMenu}
                        menuRef={menuRef}
                        backdropRef={backdropRef}
                        onPointerEnter={handleSafeAreaPointerEnter}
                        onPointerLeave={handleSafeAreaPointerLeave}
                        onPointerMove={handleSafeAreaPointerEnter}
                        onMenuMounted={handleMenuMounted}
                    />
                </Suspense>
                <Navbar onNavigate={closeMenu} />
                {children ? children : <Outlet />}
            </main>
            <Suspense fallback={<div className="h-64 w-full bg-brand-footer animate-pulse" />}>
                <Footer />
            </Suspense>
        </div>
    );
}
