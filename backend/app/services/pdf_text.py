from reportlab.pdfbase.pdfmetrics import stringWidth


def wrap_pdf_text(text: str, max_width: float, font: str, size: float) -> list[str]:
    lines: list[str] = []
    for paragraph in (text or "").splitlines() or [""]:
        words = paragraph.split()
        if not words:
            continue
        current = words[0]
        for word in words[1:]:
            candidate = f"{current} {word}"
            if stringWidth(candidate, font, size) <= max_width:
                current = candidate
                continue
            lines.extend(_split_oversized_word(current, max_width, font, size))
            current = word
        lines.extend(_split_oversized_word(current, max_width, font, size))
    return lines


def _split_oversized_word(word: str, max_width: float, font: str, size: float) -> list[str]:
    if stringWidth(word, font, size) <= max_width:
        return [word]
    chunks: list[str] = []
    current = ""
    for character in word:
        if current and stringWidth(current + character, font, size) > max_width:
            chunks.append(current)
            current = character
        else:
            current += character
    if current:
        chunks.append(current)
    return chunks
