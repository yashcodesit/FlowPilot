-- Apply once in the migrated FlowPilot database as a provisioning administrator.
BEGIN;
CREATE ROLE flowpilot_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
    NOBYPASSRLS NOREPLICATION;
GRANT USAGE ON SCHEMA public TO flowpilot_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.users, public.workflows, public.tasks, public.task_dependencies
    TO flowpilot_runtime;
GRANT USAGE ON SEQUENCE public.users_id_seq, public.workflows_id_seq,
    public.tasks_id_seq, public.task_dependencies_id_seq TO flowpilot_runtime;
COMMIT;
