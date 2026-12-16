import { Fragment, memo, useMemo } from "react";
import type { OcrPage } from "./ocrLayout";

// Size each word independently. A misread character must never move later words.
// The outer transform handles zoom without measuring or rebuilding the spans.
export const OcrTextLayer = memo(function OcrTextLayer({ layer, width, height }: {
  layer: OcrPage; width: number; height: number;
}) {
  const words = useMemo(() => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = "100px Arial, sans-serif";
    const widths = new Map<string, number>();
    return layer.words.map(({ x, y, width, height, text, startsRun }, i) => {
      const advance = widths.get(text) ?? context.measureText(text).width;
      widths.set(text, advance);
      if (!advance) return null;
      const sx = width / advance;
      // Make the whitespace just outside a line clickable. Padding is excluded
      // from the text Range, so it never expands the saved highlight.
      const before = startsRun ? height / 2 : 0;
      const after = !layer.words[i + 1] || layer.words[i + 1].startsRun ? height / 2 : 0;
      return <Fragment key={i}>
        {startsRun && i > 0 && <br />}
        <span style={{
          left: x - before, top: y, paddingLeft: before / sx, paddingRight: after / sx,
          transform: `scale(${sx}, ${height / 100})`,
        }}>{text}</span>
      </Fragment>;
    });
  }, [layer]);
  return <div className="textLayer pdf-ocr" style={{
    width: layer.width, height: layer.height,
    transform: `scale(${width / layer.width}, ${height / layer.height})`,
  }}>{words}</div>;
});
