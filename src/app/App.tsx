import { BrowserRouter as Router } from "react-router-dom";
import { Toaster } from '@components/ui/sonner';
import AppRoutes from '@/app/AppRoutes';
import ScrollToTop from '@components/ScrollToTop';
import { ThemeProvider } from '@components/ThemeProvider';

export default function App() {
  return (
    <ThemeProvider>
      <Router>
        <ScrollToTop>
          <AppRoutes />
        </ScrollToTop>

        {/* Edit me to style the toasts */}
        <Toaster
          toastOptions={{
            style: {
              background: 'var(--color-brand-footer)',
            },
            classNames: {
              success: '!text-brand-primary',
              title: '!text-brand-primary',
              description: '!text-black dark:!text-slate-100',
            },
            duration: 3000,
          }}
          closeButton
        />
      </Router>
    </ThemeProvider>
  );
}