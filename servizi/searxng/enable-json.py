import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile

import yaml


def enable_json(path):
    source = path.read_text(encoding="utf-8")
    settings = yaml.safe_load(source)
    search = settings.setdefault("search", {})
    formats = search.setdefault("formats", ["html"])
    if "json" in formats:
        return False

    original = yaml.compose(source)
    search_node = next(
        (value for key, value in original.value if key.value == "search"), None
    )
    formats_node = next(
        (value for key, value in search_node.value if key.value == "formats"), None
    ) if isinstance(search_node, yaml.MappingNode) else None

    formats.append("json")
    updated = yaml.safe_dump(settings, sort_keys=False, allow_unicode=True)
    if isinstance(formats_node, yaml.SequenceNode) and formats_node.value and not formats_node.flow_style:
        last = formats_node.value[-1]
        start = source.rfind("\n", 0, last.start_mark.index) + 1
        indent = re.match(r"[ \t]*(?=-[ \t])", source[start:])
        if indent:
            end = source.find("\n", last.end_mark.index)
            end = len(source) if end < 0 else end
            candidate = source[:end] + "\n" + indent.group() + "- json" + source[end:]
            if yaml.safe_load(candidate) == settings:
                updated = candidate

    metadata = path.stat()
    backup = path.with_name(path.name + ".atlante-backup")
    try:
        with backup.open("x", encoding="utf-8") as previous:
            os.fchmod(previous.fileno(), 0o600)
            previous.write(source)
    except FileExistsError:
        pass

    with NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as target:
        temp_path = Path(target.name)
        try:
            target.write(updated)
            target.flush()
            os.fchmod(target.fileno(), metadata.st_mode & 0o777)
            os.fchown(target.fileno(), metadata.st_uid, metadata.st_gid)
            temp_path.replace(path)
        finally:
            temp_path.unlink(missing_ok=True)
    return True


settings_path = Path(os.environ.get("SEARXNG_SETTINGS_PATH") or "/etc/searxng/settings.yml")
print("updated" if enable_json(settings_path.resolve(strict=True)) else "unchanged")
