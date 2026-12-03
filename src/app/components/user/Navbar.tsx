import { Link } from 'react-router-dom';

interface NavbarProps {
  onNavigate?: () => void;
}

export function Navbar({ onNavigate }: NavbarProps) {
  const navLinks = [
    { label: 'Alumni Directory', href: '/directory' },
    { label: 'Events', href: '/events' },
    { label: 'Bulletin', href: '/bulletin' },
    { label: 'Hall of Fame', href: '/hall-of-fame' },
    { label: 'About', href: '/about' },
    { label: 'User Manual', href: '/uploads/USER_MANUAL.pdf' }
  ];

  return (
    <nav className="bg-white border-b border-gray-200 shadow-sm relative z-40">
      <div className="max-w-5xl mx-auto px-4 md:px-8">
        <div className="flex justify-between items-center h-16">
          {/* Desktop Navigation */}
          <div className="hidden lg:flex items-center gap-6 xl:gap-8">
            {navLinks.map((link) => (
              <Link
                key={link.label}
                to={link.href}
                target={link.href.startsWith('http') || link.href.startsWith('/uploads/') ? '_blank' : '_self'}
                rel={link.href.startsWith('http') || link.href.startsWith('/uploads/') ? 'noopener noreferrer' : undefined}
                reloadDocument={link.href.startsWith('/uploads/')}
                onClick={onNavigate}
                className="text-gray-700 hover:text-brand-primary transition-colors font-medium whitespace-nowrap"
              >
                {link.label}
              </Link>
            ))}
          </div>

          {/* Donate Button */}
          <div className="hidden lg:block ml-auto">
            <Link
              to="/donate"
              onClick={onNavigate}
              className="bg-brand-accent text-white px-6 py-2 rounded-full hover:bg-brand-accent-hover transition-colors font-semibold"
            >
              Donate
            </Link>
          </div>

          {/* Mobile view - centered text */}
          <div className="lg:hidden w-full text-center text-gray-600 text-sm">
            Open menu to navigate
          </div>
        </div>
      </div>
    </nav>
  );
}
