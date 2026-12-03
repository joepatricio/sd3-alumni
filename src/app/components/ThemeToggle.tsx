import { Moon, Sun } from 'lucide-react';
import { useTheme } from './ThemeProvider';
import { cn } from '@/lib/utils';

interface ThemeToggleProps {
  variant?: 'topbar' | 'surface';
  showLabel?: boolean;
  className?: string;
}

export function ThemeToggle({
  variant = 'topbar',
  showLabel = false,
  className,
}: ThemeToggleProps) {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? 'Switch to light mode' : 'Switch to dark mode';

  const variantClasses =
    variant === 'topbar'
      ? 'text-white hover:bg-white/10 focus-visible:ring-white/60'
      : 'border border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 focus-visible:ring-brand-primary/50';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      aria-pressed={isDark}
      title={label}
      data-testid="theme-toggle"
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-lg p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 cursor-pointer',
        variantClasses,
        className
      )}
    >
      {isDark ? (
        <Sun className="h-5 w-5" aria-hidden="true" />
      ) : (
        <Moon className="h-5 w-5" aria-hidden="true" />
      )}
      {showLabel && (
        <span className="text-sm font-medium">{isDark ? 'Light Mode' : 'Dark Mode'}</span>
      )}
    </button>
  );
}
