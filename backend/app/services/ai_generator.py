from abc import ABC, abstractmethod
import json
import logging
import os
import re
from typing import Any

from dotenv import load_dotenv
import httpx
from pydantic import ValidationError

from app.schemas.generation import WorkflowGenerateRequest, WorkflowProposal

load_dotenv()

logger = logging.getLogger(__name__)

DEFAULT_MODEL = "minimaxai/minimax-m3.1-flash"
DEFAULT_BASE_URL = "https://integrate.api.nvidia.com/v1"
DEFAULT_TIMEOUT_SECONDS = 90.0


class AIServiceError(Exception):
    """Base exception for AI generation service errors."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


class AIServiceNotConfiguredError(AIServiceError):
    def __init__(
        self,
        message: str = "AI workflow generation is not configured. Missing NVIDIA_API_KEY.",
    ):
        super().__init__(message=message, status_code=503)


class AIRateLimitError(AIServiceError):
    def __init__(
        self,
        message: str = "AI service rate limit exceeded. Please try again later.",
    ):
        super().__init__(message=message, status_code=429)


class AITimeoutError(AIServiceError):
    def __init__(self, message: str = "AI service request timed out."):
        super().__init__(message=message, status_code=504)


class AIProviderError(AIServiceError):
    def __init__(
        self,
        message: str = "AI service provider encountered an error.",
        status_code: int = 502,
    ):
        super().__init__(message=message, status_code=status_code)


class AIParsingError(AIServiceError):
    def __init__(
        self,
        message: str = "Failed to parse structured workflow proposal from AI provider.",
    ):
        super().__init__(message=message, status_code=502)


def build_system_prompt() -> str:
    """Construct the system prompt enforcing structured JSON workflow output."""
    return (
        "You are an expert technical project planner and workflow architect.\n"
        "Analyze the user goal and constraints, and produce an actionable, structured workflow plan "
        "with tasks, estimated durations, priorities, and dependencies.\n\n"
        "You MUST respond ONLY with a valid JSON object strictly conforming to the following structure:\n"
        "{\n"
        '  "title": "<Concise, professional workflow title>",\n'
        '  "description": "<Optional overview of the workflow>",\n'
        '  "tasks": [\n'
        "    {\n"
        '      "ref": "T1",\n'
        '      "title": "<Actionable task title>",\n'
        '      "description": "<Task description>",\n'
        '      "priority": "low" | "medium" | "high" | "urgent",\n'
        '      "estimated_hours": 2.0,\n'
        '      "depends_on": []\n'
        "    }\n"
        "  ]\n"
        "}\n\n"
        "Planning Guidelines:\n"
        "1. Decompose the goal into 3 to 15 logical, actionable tasks.\n"
        '2. Assign each task a unique reference like "T1", "T2", "T3", etc.\n'
        "3. Provide realistic estimated durations in hours (positive float numbers).\n"
        "4. Assign appropriate priorities: 'low', 'medium', 'high', 'urgent'.\n"
        "5. Identify prerequisite dependencies ('depends_on' as a list of prerequisite task refs).\n"
        "   - Independent tasks must have an empty 'depends_on' list.\n"
        "   - Do NOT create dependency cycles. A task cannot depend on itself or future tasks.\n"
        "   - All references in 'depends_on' must match defined task references in the proposal.\n"
        "6. Provide a concise, professional title and description for the workflow.\n"
        "7. Return RAW JSON ONLY, without markdown code fences or explanatory prose."
    )


def build_user_prompt(request: WorkflowGenerateRequest) -> str:
    """Construct the user prompt with planning constraints and context."""
    prompt_lines = [
        f"User Goal: {request.goal}",
        f"Experience Level: {request.experience_level}",
    ]

    if request.deadline_days is not None:
        prompt_lines.append(f"Target Deadline: {request.deadline_days} calendar days")

    if request.hours_per_day is not None:
        prompt_lines.append(f"Available Daily Effort: {request.hours_per_day} hours/day")

    if request.additional_context:
        prompt_lines.append(f"Additional Context / Constraints: {request.additional_context}")

    return "\n".join(prompt_lines)


def extract_json_content(raw_text: str) -> str:
    """Extract raw JSON string from potentially markdown-wrapped model output."""
    text = raw_text.strip()

    # Match ```json ... ``` or ``` ... ``` anywhere in the response text
    match = re.search(r"```(?:json)?\s*\n?(.*?)\n?```", text, re.DOTALL | re.IGNORECASE)
    if match:
        return match.group(1).strip()

    # Fallback: extract substring between first '{' and last '}' if braces are present
    if "{" in text and "}" in text:
        start = text.find("{")
        end = text.rfind("}") + 1
        return text[start:end].strip()

    return text


class AIWorkflowProvider(ABC):
    """Abstract interface defining the replaceable service boundary for AI workflow providers."""

    @abstractmethod
    def generate_proposal(self, request: WorkflowGenerateRequest) -> WorkflowProposal:
        """Call AI provider to generate a structured workflow proposal."""
        raise NotImplementedError


class NvidiaWorkflowGenerator(AIWorkflowProvider):
    """
    Service to generate workflow proposals using NVIDIA's OpenAI-compatible
    Chat Completions API.
    """

    def __init__(
        self,
        api_key: str | None = None,
        model: str | None = None,
        base_url: str | None = None,
        timeout: float = DEFAULT_TIMEOUT_SECONDS,
        client: httpx.Client | None = None,
    ):
        self.api_key = api_key or os.getenv("NVIDIA_API_KEY")
        self.model = model or os.getenv("NVIDIA_MODEL") or DEFAULT_MODEL
        raw_base_url = (base_url or os.getenv("NVIDIA_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
        if raw_base_url.endswith("/chat/completions"):
            self.endpoint_url = raw_base_url
        else:
            self.endpoint_url = f"{raw_base_url}/chat/completions"

        self.timeout = timeout
        self._client = client

    def _get_client(self) -> httpx.Client:
        if self._client is not None:
            return self._client
        return httpx.Client(timeout=self.timeout)

    def generate_proposal(self, request: WorkflowGenerateRequest) -> WorkflowProposal:
        """Call NVIDIA Chat Completions API to generate a structured workflow proposal."""
        if not self.api_key:
            raise AIServiceNotConfiguredError()

        system_prompt = build_system_prompt()
        user_prompt = build_user_prompt(request)

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

        payload: dict[str, Any] = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.2,
            "response_format": {"type": "json_object"},
        }

        client = self._get_client()
        should_close_client = self._client is None

        try:
            response = client.post(
                self.endpoint_url,
                headers=headers,
                json=payload,
            )
        except httpx.TimeoutException as exc:
            logger.error("NVIDIA API request timed out: %s", type(exc).__name__)
            raise AITimeoutError() from exc
        except httpx.RequestError as exc:
            logger.error("NVIDIA API network connection error: %s", type(exc).__name__)
            raise AIProviderError("Failed to connect to AI service provider.", status_code=502) from exc
        except Exception as exc:
            logger.error("Unexpected error contacting NVIDIA API: %s", type(exc).__name__)
            raise AIProviderError("Unexpected error contacting AI service provider.", status_code=502) from exc
        finally:
            if should_close_client:
                client.close()

        # Handle HTTP status codes
        if response.status_code == 429:
            logger.warning("NVIDIA API rate limit reached (HTTP 429).")
            raise AIRateLimitError()

        if response.status_code in (401, 403):
            logger.error("NVIDIA API authentication failed (HTTP %s).", response.status_code)
            raise AIProviderError("AI service authentication failed.", status_code=502)

        if response.status_code in (408, 504):
            logger.error("NVIDIA API gateway timeout (HTTP %s).", response.status_code)
            raise AITimeoutError()

        if response.is_error:
            logger.error("NVIDIA API returned error status: %s", response.status_code)
            err_detail = "AI service provider error."
            try:
                err_json = response.json()
                if isinstance(err_json, dict) and "error" in err_json:
                    err_obj = err_json["error"]
                    if isinstance(err_obj, dict) and "message" in err_obj:
                        err_detail = f"AI service provider error: {err_obj['message']}"
                    elif isinstance(err_obj, str):
                        err_detail = f"AI service provider error: {err_obj}"
            except Exception:
                pass
            raise AIProviderError(err_detail, status_code=502)

        # Parse JSON response body
        try:
            data = response.json()
        except Exception as exc:
            logger.error("NVIDIA API returned non-JSON payload: %s", type(exc).__name__)
            raise AIParsingError("AI service returned an unreadable response.") from exc

        choices = data.get("choices")
        if not choices or not isinstance(choices, list):
            logger.error("NVIDIA API response missing valid choices array.")
            raise AIParsingError("AI service returned an unexpected response structure.")

        message = choices[0].get("message", {})
        raw_content = message.get("content")
        if not raw_content or not isinstance(raw_content, str) or not raw_content.strip():
            logger.error("NVIDIA API response choice contained empty content.")
            raise AIParsingError("AI service returned an empty response.")

        clean_json = extract_json_content(raw_content)

        try:
            proposal = WorkflowProposal.model_validate_json(clean_json)
        except (ValidationError, json.JSONDecodeError) as exc:
            logger.error("Failed to validate AI output against WorkflowProposal: %s", str(exc))
            raise AIParsingError("Could not validate structured output from AI provider.") from exc

        return proposal


class WorkflowAIGenerator(NvidiaWorkflowGenerator):
    """
    Default workflow generator adhering to the AIWorkflowProvider interface.
    Preserved for backward compatibility across existing routes and dependencies.
    """
    pass


def get_ai_generator() -> WorkflowAIGenerator:
    """FastAPI dependency providing the active AI generator instance."""
    return WorkflowAIGenerator()
