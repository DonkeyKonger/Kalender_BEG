import gzip
import json
from typing import Annotated

from fastapi import Depends, Request, Response

from app.services.price_comparison_service import PriceComparisonService
from app.services.price_comparison_storage import get_price_storage, graph_errors
from app.services.price_comparison_timing import price_timing


def price_service():
    with graph_errors():
        yield PriceComparisonService(get_price_storage())


PriceService = Annotated[PriceComparisonService, Depends(price_service)]


def catalog_response(request: Request, result: dict) -> Response:
    with price_timing("serialization"):
        payload = json.dumps(result, ensure_ascii=False,
                             allow_nan=False, separators=(",", ":")).encode("utf-8")
    headers = {"Cache-Control": "private, no-store", "Vary": "Accept-Encoding"}
    # Avoid FastAPI recursively copying thousands of already JSON-safe rows.
    encodings = {}
    for encoding in request.headers.get("accept-encoding", "").split(","):
        name, *parameters = encoding.strip().lower().split(";")
        try:
            encodings[name] = next((float(p.strip()[2:]) for p in parameters if p.strip().startswith("q=")), 1.0)
        except ValueError:
            encodings[name] = 0.0
    if len(payload) >= 1024 and encodings.get("gzip", encodings.get("*", 0)) > 0:
        with price_timing("serialization"):
            payload = gzip.compress(payload, compresslevel=1, mtime=0)
        headers["Content-Encoding"] = "gzip"
    return Response(payload, media_type="application/json", headers=headers)
