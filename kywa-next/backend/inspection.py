"""AYF inspection labels stored in Sheets and shown in reports."""
from collections import Counter

LABEL = "점검 구분"
TYPES = ("상시 안전점검", "안전보건모니터링")
UNCLASSIFIED = "미분류"


def label(record):
    return record.get("inspection_type") or UNCLASSIFIED


def annotate_report(model, records, selected):
    counts = Counter(map(label, records))
    totals = " · ".join(f"{name} {counts[name]}건" for name in (*TYPES, UNCLASSIFIED))
    model["facts"]["inspection_summary"] = f"점검 구분  {selected or '전체'}  |  {totals}"
    for detail, record in zip(model["details"], records, strict=True):
        value = label(record)
        marks = "    ".join(("■ " if value == name else "□ ") + name for name in TYPES)
        detail["inspection_marks"] = "점검 구분  " + marks + ("    미분류" if value == UNCLASSIFIED else "")
