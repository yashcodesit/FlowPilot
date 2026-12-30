import json
from importlib import import_module

import httpx
import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, inspect

from app.schemas.generation import WorkflowGenerateRequest
from app.services.ai_generator import (
    AIParsingError, GroqWorkflowGenerator, NvidiaWorkflowGenerator, PlanGenerator, get_ai_generator,
)


def plan(**fields):
    task = dict(ref="T1", title="Publish signup form", description="Embed the form on the homepage.",
                done_when="A test signup arrives in the mailing list.", estimated_hours=2,
                priority="medium", depends_on=[])
    return {"title": "Launch newsletter", "description": "Collect signups.", "tasks": [{**task, **fields}]}


def response(data):
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(data)}}]})


@pytest.mark.parametrize("bad", [
    plan(done_when=None), plan(done_when="Task is done"), plan(title="Planning"),
    plan(estimated_hours=True), plan(estimated_hours="3"), plan(depends_on=["T1"]),
    plan(depends_on=["T2"]), plan(description=" "), plan(unexpected=True),
])
def test_invalid_plan_switches_provider(bad):
    with httpx.Client(transport=httpx.MockTransport(lambda req: response(bad))) as first, \
         httpx.Client(transport=httpx.MockTransport(lambda req: response(plan()))) as second:
        generator = PlanGenerator(GroqWorkflowGenerator(api_key="fixture", client=first),
                                  NvidiaWorkflowGenerator(api_key="fixture", client=second))
        result = generator.generate_proposal(WorkflowGenerateRequest(goal="Launch newsletter"))
        assert result.tasks[0].model_dump() == plan()["tasks"][0]


def test_provider_order_and_failure(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "nvidia")
    monkeypatch.setenv("NVIDIA_API_KEY", "fixture")
    monkeypatch.setenv("GROQ_API_KEY", "fixture")
    generator = get_ai_generator()
    assert isinstance(generator.primary, NvidiaWorkflowGenerator)
    assert isinstance(generator.backup, GroqWorkflowGenerator)
    assert generator.primary.max_retries == generator.backup.max_retries == 0
    calls = []

    def post(self, url, **kwargs):
        calls.append(url)
        return httpx.Response(503) if len(calls) == 1 else response(plan())

    monkeypatch.setattr(httpx.Client, "post", post)
    assert generator.generate_proposal(WorkflowGenerateRequest(goal="Launch newsletter")).tasks
    assert calls == [generator.primary.endpoint_url, generator.backup.endpoint_url]


def test_single_provider_invalid_envelope_retries_once():
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(200, json={"choices": [None]})

    with httpx.Client(transport=httpx.MockTransport(handler)) as transport:
        generator = PlanGenerator(GroqWorkflowGenerator(api_key="fixture", client=transport))
        with pytest.raises(AIParsingError):
            generator.generate_proposal(WorkflowGenerateRequest(goal="Publish signup form"))
    assert len(calls) == 2


def test_answers_reach_provider_and_criteria_survive_save(client, monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "fixture")
    monkeypatch.delenv("NVIDIA_API_KEY", raising=False)
    prompts = []

    def handler(request):
        prompts.append(json.loads(request.content)["messages"][1]["content"])
        return response(plan())

    monkeypatch.setattr(GroqWorkflowGenerator, "_get_client",
                        lambda self: httpx.Client(transport=httpx.MockTransport(handler)))
    generated = client.post("/workflows/generate", json={
        "goal": "Launch newsletter", "audience": "Local clubs", "starting_point": "Existing website",
        "success_criteria": "Ten signups",
    }).json()
    assert all(term in prompts[0] for term in ["Local clubs", "Existing website", "Ten signups"])
    draft = client.post("/workflows/proposals/preview", json=generated["proposal"]).json()
    saved = client.post("/workflows/proposals/commit", json={"proposal": draft["proposal"]}).json()
    path = f"/workflows/{saved['workflow_id']}/tasks"
    task = client.get(path + "/with-dependencies").json()[0]
    assert task["done_when"] == saved["tasks"][0]["done_when"] == plan()["tasks"][0]["done_when"]
    assert client.patch(f"{path}/{task['id']}", json={"done_when": "   "}).status_code == 422
    assert client.patch(f"{path}/{task['id']}", json={"done_when": "One verified signup."}).status_code == 200
    assert client.get(path).json()[0]["done_when"] == "One verified signup."


def test_criteria_migration_preserves_existing_tasks():
    migration = import_module("migrations.versions.aa5e818d0ac4_task_done_when")
    with create_engine("sqlite:///:memory:").begin() as connection:
        connection.exec_driver_sql("CREATE TABLE tasks (id INTEGER PRIMARY KEY)")
        connection.exec_driver_sql("INSERT INTO tasks VALUES (42)")
        with Operations.context(MigrationContext.configure(connection)):
            migration.upgrade()
            assert connection.exec_driver_sql("SELECT id, done_when FROM tasks").one() == (42, None)
            migration.downgrade()
        assert [column["name"] for column in inspect(connection).get_columns("tasks")] == ["id"]
        assert connection.exec_driver_sql("SELECT id FROM tasks").scalar_one() == 42
