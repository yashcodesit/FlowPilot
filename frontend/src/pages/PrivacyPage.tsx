import { Link } from 'react-router-dom';

export function PrivacyPage() {
  return <article className="narrow privacy">
    <h1>Privacy</h1>
    <p>FlowPilot uses your email address and a password hash to manage your account. We store saved workflows, tasks, estimates, schedules and dependencies in PostgreSQL on Neon. Render hosts the app and API.</p>
    <h2>AI planning</h2>
    <p>When you generate a plan, FlowPilot sends your brief, answers and planning constraints to Groq or NVIDIA. If generation fails, the other provider may receive the same request. Assistant questions include the current planning context and recent chat history. Leave out passwords, confidential data and personal details you don’t need to share.</p>
    <h2>Browser storage</h2>
    <p>This tab stores a session token. Drafts stay in this browser between visits, including after sign-out. Anyone who can inspect browser storage on a shared device could read them. Clear site data to remove local copies.</p>
    <h2>Recovery and diagnostics</h2>
    <p>When you request a password reset, our email provider (Brevo or Resend) processes your address and a temporary reset link. The app stores a digest of the token. Server logs can include network addresses, routes, response codes and error types.</p>
    <h2>Deleting your data</h2>
    <p>Sign in, open Account and confirm your password to delete your account and projects. This also clears your draft in the current browser when storage is accessible. Clear site data on other devices separately. Existing backup copies may remain until they expire.</p>
    <Link to="/">Back to FlowPilot</Link>
  </article>;
}
