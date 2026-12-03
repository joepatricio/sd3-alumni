import { useEffect, type PointerEventHandler, type RefObject } from 'react';
import { Mail, Phone, MapPin, ExternalLink } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SOCIAL_LINKS } from '@/app/views/formatters';

interface MegaMenuProps {
  isOpen: boolean;
  onClose: () => void;
  menuRef?: RefObject<HTMLDivElement | null>;
  backdropRef?: RefObject<HTMLDivElement | null>;
  onPointerEnter?: PointerEventHandler<HTMLDivElement>;
  onPointerLeave?: PointerEventHandler<HTMLDivElement>;
  onPointerMove?: PointerEventHandler<HTMLDivElement>;
  onMenuMounted?: () => void;
}

export function MegaMenu({
  isOpen,
  onClose,
  menuRef,
  backdropRef,
  onPointerEnter,
  onPointerLeave,
  onPointerMove,
  onMenuMounted,
}: MegaMenuProps) {
  const navigation = [
    { label: 'Alumni Directory', href: '/directory' },
    { label: 'Events', href: '/events' },
    { label: 'Bulletin', href: '/bulletin' },
    { label: 'Hall of Fame', href: '/hall-of-fame' },
    { label: 'About', href: '/about' },
    { label: 'User Manual', href: '/uploads/USER_MANUAL.pdf' }
  ];

  useEffect(() => {
    if (isOpen) {
      onMenuMounted?.();
    }
  }, [isOpen, onMenuMounted]);

  if (!isOpen) return null;

  return (
    <>
      <div
        ref={backdropRef}
        data-testid="mega-menu-backdrop"
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 top-[60px] bg-black/30 z-[44] cursor-pointer"
      />
      <div
        id="mega-menu"
        ref={menuRef}
        data-testid="mega-menu"
        role="region"
        aria-label="Navigation menu"
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        onPointerMove={onPointerMove}
        className="fixed top-[60px] left-0 right-0 bg-white shadow-xl z-45 max-h-[calc(100dvh-60px)] overflow-y-auto"
      >
        <div className="max-w-6xl mx-auto px-4 md:px-8 py-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-start">
            {/* Main Navigation */}
            <div className="flex flex-col">
              <h3 className="text-brand-primary font-bold text-lg mb-4 uppercase tracking-wide">
                Navigate
              </h3>
              <ul className="grid grid-cols-2 gap-x-6 gap-y-3">
                {navigation.map((link) => (
                  <li key={link.label}>
                    <Link
                      to={link.href}
                      target={link.href.startsWith('http') || link.href.startsWith('/uploads/') ? '_blank' : '_self'}
                      rel={link.href.startsWith('http') || link.href.startsWith('/uploads/') ? 'noopener noreferrer' : undefined}
                      reloadDocument={link.href.startsWith('/uploads/')}
                      onClick={onClose}
                      className="text-gray-700 hover:text-brand-primary transition-colors text-base font-medium block"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="mt-5">
                <Link
                  to="/donate"
                  onClick={onClose}
                  className="inline-block bg-brand-accent text-white px-6 py-2 rounded-full hover:bg-brand-accent-hover transition-colors font-semibold"
                >
                  Donate
                </Link>
              </div>
            </div>

            {/* Follow Us */}
            <div className="flex flex-col">
              <h3 className="text-brand-primary font-bold text-lg mb-4 uppercase tracking-wide">
                Follow Us
              </h3>
              <div className="grid grid-cols-2 gap-3">
                {SOCIAL_LINKS.map((social) => (
                  <a
                    key={social.label}
                    href={social.url}
                    target='_blank'
                    rel="noopener noreferrer"
                    onClick={onClose}
                    className="flex items-center gap-3 p-3 bg-gray-100 rounded-lg hover:bg-brand-primary transition-colors group"
                  >
                    <social.icon className="w-5 h-5 text-gray-700 group-hover:text-white shrink-0" />
                    <span className="text-sm font-medium text-gray-700 group-hover:text-white truncate">
                      {social.label}
                    </span>
                  </a>
                ))}
              </div>
            </div>

            {/* Contact */}
            <div className="flex flex-col">
              <h3 className="text-brand-primary font-bold text-lg mb-4 uppercase tracking-wide">
                Contact
              </h3>
              <div className="bg-gray-50 p-4 rounded-lg border border-gray-100">
                <div className="space-y-2 text-sm text-gray-600">
                  <div className="flex items-start gap-2">
                    <MapPin className="w-4 h-4 mt-0.5 flex-shrink-0 text-brand-primary" />
                    <span>Magallanes Street, Cebu City 6000</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 flex-shrink-0 text-brand-primary" />
                    <span>+63 (32) 253-7900</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 flex-shrink-0 text-brand-primary" />
                    <span>alumni@usjr.edu.ph</span>
                  </div>
                </div>

                <a
                  href="https://usjr.edu.ph/"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onClose}
                  className="flex items-center gap-2 mt-4 text-brand-primary hover:text-brand-accent transition-colors font-medium text-sm"
                >
                  Visit USJ-R Website
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
