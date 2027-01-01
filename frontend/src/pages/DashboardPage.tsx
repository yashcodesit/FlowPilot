import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Sparkles, ArrowRight, FolderKanban, Clock, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { workflowsApi, type DailyPlan } from '../api/workflows';
import { localDate } from '../components/workflow/calendar';
import { Workflow } from '../types/workflow';
import { Button } from '../components/common/Button';
import { Card } from '../components/common/Card';
import { Badge } from '../components/common/Badge';
import { Loader } from '../components/common/Loader';
import { EmptyState } from '../components/common/EmptyState';
import { ErrorAlert } from '../components/common/ErrorAlert';
import { Modal } from '../components/common/Modal';

const PAGE_SIZE = 50;

export const DashboardPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [revision, setRevision] = useState(0);
  const [daily, setDaily] = useState<DailyPlan | null>();
  const [day, setDay] = useState(localDate);
  const refresh = () => setRevision(value => value + 1);

  // Delete workflow confirmation state
  const [deletingWorkflow, setDeletingWorkflow] = useState<Workflow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    let timer: number;
    function checkDay() {
      window.clearTimeout(timer);
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      setDay(localDate());
      timer = window.setTimeout(checkDay, midnight.getTime() - now.getTime());
    }
    checkDay();
    window.addEventListener('focus', checkDay);
    document.addEventListener('visibilitychange', checkDay);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', checkDay);
      document.removeEventListener('visibilitychange', checkDay);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    workflowsApi.daily(day, controller.signal).then(plan => {
      if (!controller.signal.aborted) setDaily(plan);
    }).catch(() => {
      if (!controller.signal.aborted) setDaily(null);
    });
    return () => controller.abort();
  }, [day, revision]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const page = await workflowsApi.summary(PAGE_SIZE, offset, controller.signal);
        if (controller.signal.aborted) return;
        setTotal(page.total);
        if (!page.items.length && offset > 0) {
          setOffset(Math.max(0, Math.ceil(page.total / PAGE_SIZE) - 1) * PAGE_SIZE);
        }
        setWorkflows(page.items.map(wf => ({
          ...wf, progress_percentage: wf.task_count ? Math.round(100 * wf.completed_task_count / wf.task_count) : 0,
        })));
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Failed to load your workflows.');
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [offset, revision]);

  const handleDeleteWorkflow = async () => {
    if (!deletingWorkflow) return;
    setIsDeleting(true);
    setError(null);
    try {
      await workflowsApi.delete(deletingWorkflow.id);
      refresh();
      setDeletingWorkflow(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete workflow.');
      setDeletingWorkflow(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
      {/* Hero Welcome & Action Banner */}
      <div
        className="card"
        style={{
          background: 'linear-gradient(135deg, rgba(41, 41, 41, 0.8) 0%, rgba(22, 22, 22, 0.95) 100%)',
          border: '1px solid var(--border-medium)',
          padding: 'clamp(1rem, 4vw, 2rem)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1.5rem',
          boxShadow: 'var(--shadow-lg), 0 0 30px rgba(129, 129, 129, 0.1)',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '0.75rem',
                color: '#a8a8a8',
                backgroundColor: 'rgba(168, 168, 168, 0.12)',
                padding: '0.2rem 0.5rem',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              FLOWPILOT WORKSPACE
            </span>
          </div>
          <h2 style={{ fontSize: '1.75rem', marginBottom: '0.5rem' }}>
            Welcome back, {user?.email.split('@')[0]}
          </h2>
          <p style={{ maxWidth: '580px', fontSize: '0.925rem' }}>
            Check what needs attention across your projects.
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
          <Button
            variant="outline"
            onClick={refresh}
            leftIcon={<RefreshCw size={15} />}
            title="Refresh workflows"
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            onClick={() => navigate('/builder')}
            leftIcon={<Sparkles size={16} />}
          >
            New AI Workflow
          </Button>
        </div>
      </div>

      <ErrorAlert message={error || ''} onDismiss={() => setError(null)} />

      {daily === undefined ? <p>Checking today’s tasks…</p> : daily === null ?
        <p role="alert">Daily tasks unavailable. Use Refresh to try again.</p> :
        <section aria-label="Daily tasks" style={{ display: 'grid', gap: '1rem',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))' }}>
          {[false, true].map(overdue => {
            const items = daily.items.filter(item => item.overdue === overdue);
            return <div key={String(overdue)} className="card">
              <h3>{overdue ? 'Overdue' : 'Today'} · {items.length}</h3>
              {!items.length && <p>{overdue ? 'Nothing overdue.' : 'No tasks scheduled today.'}</p>}
              {items.map(item => <Link key={item.task_id} to={'/workflows/' + item.workflow_id}
                style={{ display: 'grid', paddingBlock: '.75rem', overflowWrap: 'anywhere',
                  borderBottom: '1px solid var(--border-medium)' }}>
                <strong>{item.title}</strong>
                <small>{item.workflow_title} · Due {item.due}{item.paused && ' · Blocked'}</small>
              </Link>)}
            </div>;
          })}
          {!!daily.unavailable && <p>Could not schedule {daily.unavailable} project(s). Check task estimates.</p>}
        </section>}

      {/* Main Content: Workflow Grid or Empty State */}
      <div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '1.25rem',
          }}
        >
          <h3>Your Workflows</h3>
          <span style={{ fontSize: '0.8125rem', color: 'var(--text-tertiary)' }}>
            {total} {total === 1 ? 'workflow' : 'workflows'} total
          </span>
        </div>

        {isLoading ? (
          <Loader message="Loading your workflows..." />
        ) : error && !workflows.length ? (
          <Button variant="outline" onClick={refresh}>Retry loading projects</Button>
        ) : workflows.length === 0 ? (
          <EmptyState
            icon={<FolderKanban size={40} style={{ color: 'var(--primary)' }} />}
            title="No workflows yet"
            description="You haven't generated or saved any workflows. Tell FlowPilot what you want to achieve, and let AI structure the tasks and dependencies for you."
            action={
              <Button
                variant="primary"
                onClick={() => navigate('/builder')}
                leftIcon={<Sparkles size={16} />}
              >
                Create Your First Workflow
              </Button>
            }
          />
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))',
              gap: '1.25rem',
            }}
          >
            {workflows.map((wf) => (
              <Card
                key={wf.id}
                hoverable
                style={{
                  position: 'relative',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  minHeight: '190px',
                }}
              >
                <div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: '0.75rem',
                    }}
                  >
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.75rem',
                        color: 'var(--text-tertiary)',
                        backgroundColor: 'var(--bg-tertiary)',
                        padding: '0.15rem 0.45rem',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    >
                      #{wf.id}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      <Badge type="status" value={wf.status} />
                      <button
                        type="button"
                        title="Delete workflow"
                        onClick={() => setDeletingWorkflow(wf)}
                        style={{
                          position: 'relative',
                          zIndex: 1,
                          background: 'transparent',
                          border: 'none',
                          cursor: 'pointer',
                          color: 'var(--text-tertiary)',
                          display: 'flex',
                          alignItems: 'center',
                          padding: '0.2rem',
                          borderRadius: 'var(--radius-sm)',
                          transition: 'color var(--transition-fast)',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.color = '#939393'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-tertiary)'; }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  <h4 style={{ marginBottom: '0.375rem', color: 'var(--text-primary)' }}>
                    <Link className="workflow-card-link" to={`/workflows/${wf.id}`}>{wf.title}</Link>
                  </h4>
                  {wf.description && (
                    <p
                      style={{
                        fontSize: '0.8125rem',
                        color: 'var(--text-secondary)',
                        lineHeight: 1.4,
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                    >
                      {wf.description}
                    </p>
                  )}
                </div>

                <div style={{ marginTop: '1.25rem' }}>
                  {/* Task Progress Bar if tasks exist */}
                  {wf.task_count != null && wf.task_count > 0 && (
                    <div style={{ marginBottom: '0.875rem' }}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          fontSize: '0.75rem',
                          color: 'var(--text-tertiary)',
                          marginBottom: '0.25rem',
                        }}
                      >
                        <span>Progress</span>
                        <span>
                          {wf.completed_task_count} / {wf.task_count} tasks ({wf.progress_percentage}%)
                        </span>
                      </div>
                      <div
                        style={{
                          height: '6px',
                          backgroundColor: 'var(--bg-tertiary)',
                          borderRadius: '3px',
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          style={{
                            height: '100%',
                            width: `${wf.progress_percentage}%`,
                            background:
                              wf.progress_percentage === 100
                                ? 'var(--status-completed)'
                                : 'linear-gradient(90deg, var(--primary) 0%, var(--accent) 100%)',
                            borderRadius: '3px',
                            transition: 'width 0.3s ease',
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '0.75rem',
                      color: 'var(--text-tertiary)',
                      borderTop: '1px solid var(--border-subtle)',
                      paddingTop: '0.75rem',
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.375rem' }}>
                      <Clock size={13} />
                      {new Date(wf.created_at).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                    <span
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.25rem',
                        color: 'var(--primary)',
                        fontWeight: 600,
                      }}
                    >
                      View Details <ArrowRight size={13} />
                    </span>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
        {total > PAGE_SIZE && (
          <nav aria-label="Workflow pages">
            <Button disabled={isLoading || offset === 0} onClick={() => setOffset(offset - PAGE_SIZE)}>Previous</Button>
            <span> Page {offset / PAGE_SIZE + 1} of {Math.ceil(total / PAGE_SIZE)} </span>
            <Button disabled={isLoading || offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>Next</Button>
          </nav>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={!!deletingWorkflow}
        onClose={() => !isDeleting && setDeletingWorkflow(null)}
        title="Delete Workflow"
        maxWidth="460px"
        footer={
          <>
            <Button variant="outline" onClick={() => setDeletingWorkflow(null)} disabled={isDeleting}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={handleDeleteWorkflow}
              isLoading={isDeleting}
              leftIcon={<Trash2 size={16} />}
              style={{ background: 'linear-gradient(135deg, #545454 0%, #434343 100%)' }}
            >
              Delete Workflow
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.875rem', fontSize: '0.875rem' }}>
          <p>
            Are you sure you want to permanently delete <strong style={{ color: 'var(--text-primary)' }}>"{deletingWorkflow?.title}"</strong>?
          </p>
          <p style={{ color: '#bbbbbb', fontSize: '0.8125rem' }}>
            This will also delete all associated tasks and dependencies. This action cannot be undone.
          </p>
        </div>
      </Modal>
    </div>
  );
};
