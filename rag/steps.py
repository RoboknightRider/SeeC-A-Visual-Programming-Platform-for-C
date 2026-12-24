"""
steps.py — tutorial levels and their steps: reading them from node_registry.json, describing them to
the AI, and checking them (POST /api/validate-step).
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, Field

import compiler

REGISTRY_PATH = Path(__file__).resolve().parent / "node_registry.json"

# --------------------------------------------------------------------------- #
# Levels and steps
# --------------------------------------------------------------------------- #
_registry: dict[str, Any] = {"mtime": None, "levels": {}}


def levels() -> dict[str, dict[str, Any]]:
    mtime = REGISTRY_PATH.stat().st_mtime_ns if REGISTRY_PATH.exists() else None
    if mtime != _registry["mtime"]:
        nodes = json.loads(REGISTRY_PATH.read_text(encoding="utf-8")).get("nodes", []) if mtime else []
        _registry.update(mtime=mtime, levels={n["id"]: n for n in nodes})
    return _registry["levels"]


def get_level(level_id: str) -> dict[str, Any]:
    level = levels().get(level_id)
    if level is None:
        raise HTTPException(status_code=404, detail=f"unknown level '{level_id}'")
    return level


def get_step(level: dict[str, Any], index: int) -> dict[str, Any]:
    steps = level.get("tutorialSteps", [])
    if not 0 <= index < len(steps):
        raise HTTPException(status_code=422, detail=f"stepIndex must be between 0 and {len(steps) - 1}")
    return steps[index]


def static_hint(step: dict[str, Any]) -> str:
    if step.get("hint"):
        return step["hint"]
    kind = step.get("stepType")
    if kind == "connect" and required_connections(step):
        return " Then: ".join(f"Drag from the {c['fromHandle']} handle of the {c['fromNodeType']} node "
                              f"to the {c['toHandle']} handle of the {c['toNodeType']} node."
                              for c in required_connections(step))
    if kind == "configure" and step.get("fieldKey"):
        node = f"{step['nodeType']} node" if step.get("nodeType") else "node"
        return f"Click into the {step['fieldKey']} box on the {node} and type the value from the instruction."
    if kind == "drag":
        return "Find the highlighted node in the palette on the left and drag it onto the canvas."
    if kind == "execute":
        return "Press Run in the top bar, then read the terminal output at the bottom."
    return step.get("instructionText", "")


def describe_step(level: dict[str, Any], index: int, step: dict[str, Any]) -> str:
    lines = [f"Level: {level['displayName']} (step {index + 1} of {len(level['tutorialSteps'])}, a {step['stepType']} step)",
             f"Instruction: {step['instructionText']}"]
    if step.get("why"):
        lines.append(f"Why this step: {step['why']}")
    if step.get("nodeType"):
        lines.append(f"Node to edit: {step['nodeType']} (only this node; other nodes may have a field with the same name)")
    for c in required_connections(step):
        lines.append(f"Required connection: {c['fromNodeType']}.{c['fromHandle']} -> {c['toNodeType']}.{c['toHandle']}")
    if step.get("expectedFields"):
        lines.append("Fields to edit (all on the same node): " + ", ".join(
            f"{key} matching /{pattern}/" for key, pattern in step["expectedFields"].items()))
    elif step.get("fieldKey"):
        lines.append(f"Field to edit: {step['fieldKey']}")
    if step.get("expectedValue") and not (step["stepType"] == "configure" and step.get("expectedFields")):
        lines.append(f"Expected {'output' if step['stepType'] == 'execute' else 'value'} (regex): {step['expectedValue']}")
    return "\n".join(lines)


def required_connections(step: dict[str, Any]) -> list[dict[str, str]]:
    """Every connection a connect step needs: `connections` when given, else `connection`."""
    if step.get("connections"):
        return step["connections"]
    return [step["connection"]] if step.get("connection") else []


def safe_regex(pattern: str | None) -> re.Pattern | None:
    if pattern is None:
        return None
    try:
        return re.compile(pattern)
    except re.error:
        return None


# --------------------------------------------------------------------------- #
# Checking a step
# --------------------------------------------------------------------------- #
class EdgeInfo(BaseModel):
    fromType: str
    fromHandle: str
    toType: str
    toHandle: str


class ValidateStepRequest(BaseModel):
    levelId: str
    stepIndex: int = Field(ge=0)
    # execute steps
    code: str | None = Field(default=None, max_length=compiler.MAX_SOURCE_BYTES)
    stdin: str = Field(default="", max_length=compiler.MAX_STDIN_BYTES)
    # configure steps: the edited field's value
    fieldValue: str | None = Field(default=None, max_length=2000)
    # multi-field configure steps (step has expectedFields): every required field of one node
    fieldValues: dict[str, str] | None = Field(default=None, max_length=20)
    # configure steps: whether that node is connected into the program (below Main or another
    # root). A floating node is never compiled, so it can't pass. None = not sent (older frontends).
    nodeConnected: bool | None = None
    # connect steps: the canvas's edges, by node type; only those that are part of the program
    edges: list[EdgeInfo] | None = Field(default=None, max_length=500)
    # drag steps: node types added since the step began
    addedNodeTypes: list[str] | None = Field(default=None, max_length=200)
    # execute steps: answer as NDJSON lines, {"event": "stage", "stage": "compiling" | "running"}
    # while it works, then {"event": "result", ...the usual body...}, so the UI can show progress.
    stream: bool = False


def execute_result(step: dict[str, Any], run: compiler.RunResult) -> dict[str, Any]:
    regex = safe_regex(step.get("expectedValue"))
    result: dict[str, Any] = {"stepType": "execute", "passed": False, "run": run.to_dict()}
    if not run.ok:
        result["message"] = run.message
    elif regex and not regex.search(run.stdout.replace("\r\n", "\n")):
        result["message"] = "It runs, but the output isn't what this step expects yet."
    else:
        result.update(passed=True, message="It runs, and the output is right!" if regex else "It runs!")
    return result


def _verdict(step: dict[str, Any], passed: bool, **details: Any) -> dict[str, Any]:
    return {"stepType": step["stepType"], "passed": passed, **details,
            "message": "Nice work!" if passed else static_hint(step)}


def _sent(value: Any, message: str) -> Any:
    """`value`, or HTTP 422 when the request left it out."""
    if value is None:
        raise HTTPException(status_code=422, detail=message)
    return value


def _field_ok(pattern: str | None, value: str) -> bool:
    """Without a (valid) pattern, anything but an empty value will do."""
    regex = safe_regex(pattern)
    return bool(regex.search(value) if regex else value.strip())


def _check_configure(step: dict[str, Any], req: ValidateStepRequest) -> dict[str, Any]:
    if req.nodeConnected is False:
        return {**_verdict(step, False), "notConnected": True,
                "message": "That node isn't connected to Main, so it isn't part of the program. "
                           "Connect it into the chain below Main, then check again."}
    if step.get("expectedFields"):
        # Every field must match, all on the same node (the frontend sends that node's values).
        values = _sent(req.fieldValues, "this step checks several fields: send 'fieldValues'")
        wrong = [key for key, pattern in step["expectedFields"].items() if not _field_ok(pattern, values.get(key, ""))]
        return _verdict(step, not wrong, failedFields=wrong)
    return _verdict(step, _field_ok(step.get("expectedValue"), _sent(req.fieldValue, "configure steps need 'fieldValue'")))


def _check_connect(step: dict[str, Any], req: ValidateStepRequest) -> dict[str, Any]:
    needed = required_connections(step)
    edges = _sent(req.edges if needed else None, "connect steps need 'edges'")
    made = {(e.fromType, e.fromHandle, e.toType, e.toHandle) for e in edges}
    missing = [c for c in needed if (c["fromNodeType"], c["fromHandle"], c["toNodeType"], c["toHandle"]) not in made]
    return _verdict(step, not missing, missingConnections=[
        f"{c['fromNodeType']}.{c['fromHandle']} -> {c['toNodeType']}.{c['toHandle']}" for c in missing])


def _check_drag(step: dict[str, Any], req: ValidateStepRequest) -> dict[str, Any]:
    wanted = re.search(r"palette-item-([\w-]+)", step.get("targetSelector", ""))
    added = _sent(req.addedNodeTypes, "drag steps need 'addedNodeTypes'")
    return _verdict(step, wanted is not None and wanted[1] in added)


_CANVAS_CHECKS = {"configure": _check_configure, "connect": _check_connect, "drag": _check_drag}


def check_canvas_step(step: dict[str, Any], req: ValidateStepRequest) -> dict[str, Any]:
    """Checks any step but an execute one, by the rules in src/components/tutorial/validation/."""
    check = _CANVAS_CHECKS.get(step["stepType"])
    if check is None:
        raise HTTPException(status_code=422, detail=f"unknown step type '{step['stepType']}'")
    return check(step, req)
