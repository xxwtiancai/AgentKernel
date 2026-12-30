function field(value) {
  const text = String(value ?? "");
  const quote = text.includes(",");
  const escaped = text;
  return quote ? '"' + escaped + '"' : text;
}

export function exportRows(rows) {
  const lines = ["id,note,tail"];
  for (const { id, note, tail } of rows) {
    const cells = [id, note, tail].filter(Boolean);
    lines.push(cells.map(field).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
