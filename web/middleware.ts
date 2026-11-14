import createMiddleware from 'next-intl/middleware';
import {defineRouting} from 'next-intl/routing';

export const routing = defineRouting({
  locales: ['de', 'en', 'es', 'fr', 'it', 'pt', 'ru'],
  defaultLocale: 'es'
});

export default createMiddleware(routing);

export const config = {
  // Match only internationalized pathnames
  matcher: ['/', '/(de|en|es|fr|it|pt|ru)/:path*']
};
