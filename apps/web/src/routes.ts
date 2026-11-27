import type { Component } from 'svelte';

export type Access = 'public' | 'auth' | 'guest'; // guest = nur ausgeloggt (eingeloggt → "/")
export interface RouteDef {
  path: string;
  access: Access;
  load: () => Promise<{ default: Component<any> }>;
  title?: string;
  redirect?: (params: Record<string, string>) => string;
}

// Routen der App
export const routes: RouteDef[] = [
  { path: '/', access: 'auth', load: () => import('./pages/Home.svelte'), title: 'Projects' },
  { path: '/login', access: 'guest', load: () => import('./pages/auth/Welcome.svelte'), title: 'Welcome' },
  { path: '/password', access: 'guest', load: () => import('./pages/auth/PasswordLogin.svelte'), title: 'Sign in' },
  { path: '/signup', access: 'guest', load: () => import('./pages/auth/Signup.svelte'), title: 'Sign up' },
  { path: '/signup/:step', access: 'guest', load: () => import('./pages/auth/Signup.svelte'), title: 'Sign up' },
  { path: '/registration-complete', access: 'public', load: () => import('./pages/auth/RegistrationComplete.svelte'), title: 'Welcome' },
  { path: '/confirm-email', access: 'public', load: () => import('./pages/auth/ConfirmEmail.svelte'), title: 'Confirm email' },
  { path: '/confirm-email/*', access: 'public', load: () => import('./pages/auth/ConfirmEmail.svelte'), title: 'Confirm email' },
  { path: '/verify-existing-email', access: 'public', load: () => import('./pages/auth/VerifyExistingEmail.svelte'), title: 'Verify email' },
  { path: '/forgot', access: 'public', load: () => import('./pages/auth/Forgot.svelte'), title: 'Reset password' },
  { path: '/forgot/:code', access: 'public', load: () => import('./pages/auth/Forgot.svelte'), title: 'Reset password' },
  { path: '/auth/sso-callback', access: 'public', load: () => import('./pages/auth/SsoCallback.svelte') },
  { path: '/sso-callback', access: 'public', load: () => import('./pages/auth/SsoCallback.svelte') },
  { path: '/plans', access: 'auth', load: () => import('./pages/Plans.svelte'), title: 'Plans' },
  { path: '/plans/buy-more', access: 'auth', load: () => import('./pages/Plans.svelte'), title: 'Plans' },
  { path: '/billing/success', access: 'auth', load: () => import('./pages/BillingResult.svelte'), title: 'Billing' },
  { path: '/billing/canceled', access: 'auth', load: () => import('./pages/BillingResult.svelte'), title: 'Billing' },
  { path: '/book-demo', access: 'auth', load: () => import('./pages/BookDemo.svelte'), title: 'Book demo' },
  { path: '/invitations', access: 'auth', load: () => import('./pages/Invitations.svelte'), title: 'Invitations' },
  { path: '/invitation/:projectId', access: 'auth', load: () => import('./pages/Invitations.svelte'), title: 'Invitation' },
  { path: '/project/new', access: 'auth', load: () => import('./pages/NewProject.svelte'), title: 'Create new project' },
  { path: '/project/:projectId', access: 'auth', load: () => import('./pages/ProjectRedirect.svelte') },
  { path: '/project/:projectId/new', access: 'auth', load: () => import('./pages/NewScenario.svelte') },
  { path: '/project/:projectId/scenario/:evaluationId', access: 'auth', load: () => import('./workspace/Workspace.svelte') },
  { path: '/project/:projectId/scenario/:evaluationId/site', access: 'auth', load: () => import('./workspace/Workspace.svelte') },
  { path: '/shared/project', access: 'public', load: () => import('./pages/SharedProject.svelte'), title: 'Shared project' },
  { path: '/settings', access: 'auth', load: () => import('./pages/settings/Settings.svelte'), redirect: () => '/settings/account' },
  { path: '/settings/:section', access: 'auth', load: () => import('./pages/settings/Settings.svelte'), title: 'Settings' },
  // Verwaltung (nur ADMIN_EMAILS; die Seite prüft selbst und leitet sonst um)
  { path: '/admin', access: 'auth', load: () => import('./pages/admin/Admin.svelte'), redirect: () => '/admin/overview' },
  { path: '/admin/:section', access: 'auth', load: () => import('./pages/admin/Admin.svelte') },
  { path: '/terms-and-conditions', access: 'public', load: () => import('./pages/Legal.svelte'), title: 'Terms & Conditions' },
  { path: '/privacy-policy', access: 'public', load: () => import('./pages/Legal.svelte'), title: 'Privacy Policy' },
  { path: '/cookies', access: 'public', load: () => import('./pages/Legal.svelte'), title: 'Cookies' },
  { path: '/404', access: 'public', load: () => import('./pages/NotFound.svelte'), title: 'Not found' },
  { path: '/embed/*', access: 'public', load: () => import('./pages/Embed.svelte'), title: 'PLOTRA demo' }
];
