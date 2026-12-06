import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Sparkles, ArrowRight, FolderKanban, Clock, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { workflowsApi } from '../api/workflows';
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
  const refresh = () => setRevision(value => value + 1);

  // Delete workflow confirmation state
  const [deletingWorkflow, setDeletingWorkflow] = useState<Workflow | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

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
          background: 'linear-gradient(135deg, rgba(30, 38, 61, 0.8) 0%, rgba(15, 20, 34, 0.95) 100%)',
          border: '1px solid var(--border-medium)',
          padding: '2rem',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '1.5rem',
          boxShadow: 'var(--shadow-lg), 0 0 30px rgba(99, 102, 241, 0.1)',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
            <span
              style={{
                fontFamily: 'var(--font-mono)',
                fontSize: '0.75rem',
                color: '#38bdf8',
                backgroundColor: 'rgba(56, 189, 248, 0.12)',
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
            Convert messy project briefs and technical goals into validated, dependency-aware workflows with topological scheduling.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.75rem' }}>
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
              gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
              gap: '1.25rem',
            }}
          >
            {workflows.map((wf) => (
              <Card
                key={wf.id}
                hoverable
                style={{
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  minHeight: '190px',
                }}
                onClick={() => navigate(`/workflows/${wf.id}`)}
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
                      {/* Delete button — stops propagation to prevent navigation */}
                      <button
                        type="button"
                        title="Delete workflow"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeletingWorkflow(wf);
                        }}
                        style={{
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
                        onMouseEnter={(e) => { e.currentTarget.style.color = '#f87171'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-tertiary)'; }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  <h4 style={{ marginBottom: '0.375rem', color: 'var(--text-primary)' }}>
                    {wf.title}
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
              style={{ background: 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)' }}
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
          <p style={{ color: '#fca5a5', fontSize: '0.8125rem' }}>
            This will also delete all associated tasks and dependencies. This action cannot be undone.
          </p>
        </div>
      </Modal>
    </div>
  );
};
