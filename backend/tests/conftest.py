import os
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.engine import Engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ["JWT_SECRET_KEY"] = "test-secret-key-for-flowpilot-jwt-tests-123456789"
os.environ["JWT_ALGORITHM"] = "HS256"

from app.core.auth import get_current_user
from app.core.rate_limiter import limiter
from app.core.security import get_password_hash
from app.db.base import Base
from app.db.session import get_db
from app.main import app
from app.models.task import Task
from app.models.user import User
from app.models.workflow import Workflow


@pytest.fixture(autouse=True)
def isolate_rate_limiter():
    """Ensure rate-limiter state is isolated across test executions and does not contaminate tests."""
    was_enabled = limiter.enabled
    limiter.enabled = False
    limiter.reset()
    try:
        yield
    finally:
        limiter.reset()
        limiter.enabled = was_enabled


@event.listens_for(Engine, "connect")
def set_sqlite_pragma(dbapi_connection, connection_record):
    if type(dbapi_connection).__module__.startswith("sqlite"):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


TEST_ENGINE = create_engine(
    "sqlite:///:memory:",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(
    bind=TEST_ENGINE,
    autocommit=False,
    autoflush=False,
)


@pytest.fixture(scope="function")
def db_session():
    """Create a fresh isolated database schema for each test."""
    Base.metadata.create_all(bind=TEST_ENGINE)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=TEST_ENGINE)


@pytest.fixture
def sample_user(db_session):
    """Create a default sample user for tests."""
    user = User(
        email="testuser@example.com",
        hashed_password=get_password_hash("password123"),
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


@pytest.fixture
def other_user(db_session):
    """Create a second distinct user for multi-tenant and IDOR authorization tests."""
    user = User(
        email="otheruser@example.com",
        hashed_password=get_password_hash("otherpassword123"),
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)
    return user


@pytest.fixture(scope="function")
def client(db_session, sample_user):
    """FastAPI TestClient with overridden get_db and authenticated sample_user dependency."""
    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_current_user] = lambda: sample_user
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture(scope="function")
def unauthenticated_client(db_session):
    """FastAPI TestClient with only get_db overridden, requiring real JWT authentication."""
    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def sample_workflow(db_session, sample_user):
    """Create a sample workflow owned by sample_user for testing."""
    workflow = Workflow(
        title="Sample Workflow",
        description="A test workflow description",
        status="draft",
        user_id=sample_user.id,
    )
    db_session.add(workflow)
    db_session.commit()
    db_session.refresh(workflow)
    return workflow


@pytest.fixture
def sample_task(db_session, sample_workflow):
    """Create a sample task for testing."""
    task = Task(
        workflow_id=sample_workflow.id,
        title="Initial Task Title",
        description="Initial task description",
        priority="medium",
        status="pending",
        estimated_hours=4.0,
    )
    db_session.add(task)
    db_session.commit()
    db_session.refresh(task)
    return task
