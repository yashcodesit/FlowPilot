import { SiteFooter } from '../components/layout/SiteFooter.tsx';
import { ArrowDown, ArrowRight, Check, Clock3, GitBranch, Layers3, Sparkles } from 'lucide-react';

export function LandingPage({ signedIn = false }: { signedIn?: boolean }) {
  const destination = signedIn ? '/dashboard' : '/register';
  return (
    <div className="landing">
      <header className="lp-header">
        <nav className="lp-wrap lp-nav" aria-label="Main navigation">
          <a className="lp-brand" href="/" aria-label="FlowPilot home"><span><Sparkles size={20} /></span>FlowPilot</a>
          <div className="lp-navlinks">
            <a href="#how-it-works">How it works</a>
            <a className="lp-login" href={signedIn ? '/dashboard' : '/login'}>{signedIn ? 'Dashboard' : 'Log in'} <ArrowRight size={15} /></a>
          </div>
        </nav>
      </header>
      <main>
        <section className="lp-wrap lp-hero" aria-labelledby="hero-title">
          <div className="lp-copy">
            <p className="lp-kicker"><span /> AI workflow planner</p>
            <h1 id="hero-title">From project brief<br />to <em>clear next steps.</em></h1>
            <p className="lp-lede">Turn your goal into tasks, connect their dependencies, and see what can start today. Review the plan before your team gets to work.</p>
            <div className="lp-actions">
              <a className="lp-primary" href={destination}>{signedIn ? 'Open dashboard' : 'Create a workflow'} <ArrowRight size={18} /></a>
              <a className="lp-textlink" href="#example">Explore an example <ArrowDown size={16} /></a>
            </div>
          </div>
          <figure id="example" className="lp-example" aria-labelledby="example-title">
            <figcaption className="lp-example-head">
              <span className="lp-label"><GitBranch size={15} /> Example workflow</span>
              <strong id="example-title">Website launch</strong>
            </figcaption>
            <div className="lp-diagram">
              <div className="lp-node lp-start"><span className="lp-node-icon"><Check size={16} /></span><span>Approve brief</span><small>1h</small></div>
              <div className="lp-branches" aria-hidden="true"><i /><i /></div>
              <div className="lp-parallel">
                <div className="lp-node"><span>Write copy</span><small>3h</small></div>
                <div className="lp-node"><span>Design page</span><small>4h</small></div>
              </div>
              <div className="lp-branches lp-merge" aria-hidden="true"><i /><i /></div>
              <div className="lp-node lp-end"><Layers3 size={15} /><span>Publish site</span><small>1h</small></div>
            </div>
            <div className="lp-example-foot"><span><Clock3 size={15} /> Earliest finish</span><strong>6 hours</strong></div>
          </figure>
        </section>
        <section id="how-it-works" className="lp-how" aria-labelledby="how-title">
          <div className="lp-wrap">
            <p className="lp-kicker">How it works</p>
            <h2 id="how-title">Plan the work in three steps.</h2>
            <ol className="lp-steps">
              <li><Sparkles /><h3>Describe your goal</h3><p>Write a project brief in your own words. FlowPilot drafts tasks and estimates for you to review.</p></li>
              <li><GitBranch /><h3>Connect the tasks</h3><p>Edit the draft and choose prerequisites. The dependency graph shows what can run in parallel.</p></li>
              <li><Clock3 /><h3>Track your schedule</h3><p>Save the workflow, see each task’s earliest start, and update its status as work gets done.</p></li>
            </ol>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
