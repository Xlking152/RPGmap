"""Read-only, content-addressed source inventory for RPGmap. Python 3.11+."""

import argparse
import codecs
import hashlib
import json
import os
import re
import stat
from collections import Counter
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote

SCHEMA = "rpgmap-source-inventory/v1"
PAGES = {".htm", ".html", ".xhtml"}
INDEXES = {".hhc", ".hhk"}
TEXT = PAGES | INDEXES | set(".txt .md .markdown .json .jsonl .ndjson .csv .tsv .xml .yml .yaml .toml .ini .hhp .rst".split())


def linked(info):
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def checked(path):
    path = Path(os.path.abspath(path))
    for part in [*reversed(path.parents), path]:
        if linked(part.lstat()) or (os.name == "nt" and ":" in part.name):
            raise ValueError("links, junctions and alternate streams are not supported")
    return path.resolve(strict=True)


def entries(source, warnings):
    if source.is_file():
        yield source.name, source
        return
    if not source.is_dir():
        raise ValueError("source must be a regular file or directory")
    stack = [source]
    while stack:
        for file in sorted(stack.pop().iterdir()):
            rel = file.relative_to(source).as_posix()
            info = file.lstat()
            if linked(info) or not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)):
                warnings.append({"path": rel, "reason": "skipped-link-or-special-file"})
            elif stat.S_ISDIR(info.st_mode):
                stack.append(file)
            else:
                yield rel, file


def clean(text):
    return " ".join(unescape(re.sub(r"<[^>]+>", " ", text)).split())[:120]


class Sitemap(HTMLParser):
    """CHM index references are labels only. Never open their target paths."""

    def __init__(self, directory, labels):
        super().__init__()
        self.directory, self.labels, self.label = directory, labels, ""

    def handle_starttag(self, tag, attrs):
        if tag == "object":
            self.label = ""
        if tag != "param":
            return
        props = dict(attrs)
        key, value = (props.get("name") or "").lower(), props.get("value") or ""
        if key == "name":
            self.label = clean(value)
        if key == "local" and value and self.label:
            target = unquote(value.split("#", 1)[0]).replace("\\", "/")
            if not target.startswith("/") and ":" not in target and ".." not in target.split("/"):
                self.labels.setdefault((self.directory / target).as_posix().casefold(), self.label)


def metadata(file, rel, size, labels):
    ext = file.suffix.lower()
    if ext not in TEXT:
        return None, None, "container-only" if ext == ".chm" else None
    limit = 8 * 1024 * 1024 if ext in INDEXES else 256 * 1024
    with file.open("rb") as stream:
        raw = stream.read(limit)
    if raw.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
        candidates = ["utf-16"]
    elif b"\x00" in raw:
        return None, None, "binary-in-text"
    else:
        candidates = ["utf-8-sig"] if raw.startswith(codecs.BOM_UTF8) else ["utf-8", "gb18030"]
    for encoding in candidates:
        try:
            text = codecs.getincrementaldecoder(encoding)().decode(raw, final=size <= limit)
            break
        except UnicodeDecodeError:
            pass
    else:
        return None, None, "unknown-encoding"
    title = ""
    if ext in INDEXES:
        parser = Sitemap(Path(rel).parent, labels)
        parser.feed(text)
        parser.close()
    if ext in PAGES | INDEXES | {".xml"}:
        match = re.search(r"<(title|h1)\b[^>]*>(.{1,2048}?)</\1\s*>", text, re.I | re.S)
        title = clean(match[2]) if match else ""
    elif ext in {".md", ".markdown", ".txt", ".rst"}:
        title = next((clean(line.lstrip("# ")) for line in text.splitlines() if line.strip()), "")
    elif ext == ".json" and size <= limit:
        try:
            data = json.loads(text)
            if isinstance(data, dict):
                title = next((clean(data[k]) for k in ("title", "name") if isinstance(data.get(k), str)), "")
        except (ValueError, RecursionError):
            return encoding, None, "invalid-json"
    return encoding, title or None, "truncated-index" if ext in INDEXES and size > limit else None


def inventory(source, previous):
    old = {}
    if previous:
        if not previous.is_file():
            raise ValueError("previous inventory must be a regular JSON file")
        document = json.loads(previous.read_text(encoding="utf-8-sig"))
        if not isinstance(document, dict) or document.get("schema") != SCHEMA:
            raise ValueError("incompatible previous inventory")
        old = {row["path"]: row for row in document["files"]}
    warnings, rows, labels, seen = [], [], {".hhc": {}, ".hhk": {}}, {}
    counts, tree = Counter(), hashlib.sha256()
    for rel, file in sorted(entries(source, warnings)):
        ext = file.suffix.lower()
        size = file.stat().st_size
        with file.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        tree.update(rel.encode("utf-8") + b"\0" + bytes.fromhex(digest))
        cached = old.pop(rel, None)
        status = "added" if not cached else "unchanged" if cached["sha256"] == digest else "changed"
        if status == "unchanged" and ext not in INDEXES:
            encoding, heading, warning = cached["encoding"], cached["heading"], cached.get("warning")
            counts["reused"] += 1
        else:
            encoding, heading, warning = metadata(file, rel, size, labels.get(ext))
        row = dict(path=rel, ext=ext, bytes=size, sha256=digest, status=status, encoding=encoding, heading=heading)
        if warning:
            row["warning"] = warning
            warnings.append({"path": rel, "reason": warning})
        if digest in seen:
            row["duplicateOf"] = seen[digest]
            counts["duplicates"] += 1
        seen.setdefault(digest, rel)
        counts["bytes"] += size
        counts["pages"] += ext in PAGES
        counts[status] += 1
        rows.append(row)
    for row in rows:
        key = row["path"].casefold()
        row["title"] = labels[".hhc"].get(key) or row["heading"] or labels[".hhk"].get(key) or Path(row["path"]).stem[:120]
    summary = {key: counts[key] for key in "bytes pages duplicates added changed unchanged reused".split()}
    summary.update(files=len(rows), deleted=len(old), warnings=len(warnings))
    origin = dict(name=source.name, kind="file" if source.is_file() else "directory", treeSha256=tree.hexdigest())
    return dict(schema=SCHEMA, source=origin, summary=summary, files=rows, deleted=sorted(old), warnings=warnings)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--previous", type=Path)
    args = parser.parse_args()
    try:
        source = checked(args.source)
        out = checked(args.out.parent) / args.out.name
        if (not args.out.name or ":" in args.out.name or out.is_reserved()
                or out.is_relative_to(source) or os.path.lexists(out)):
            raise ValueError("choose a new output file outside the source tree")
        result = inventory(source, checked(args.previous) if args.previous else None)
        payload = (json.dumps(result, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        with out.open("xb") as stream:
            stream.write(payload)
        print(json.dumps(result["summary"]))
    except OSError as exc:
        parser.error(exc.strerror or type(exc).__name__)
    except (KeyError, TypeError, ValueError, RecursionError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
