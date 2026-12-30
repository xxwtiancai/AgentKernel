function field(value) {
  const text = String(value ?? "");
  const quote = /[,\"]/.test(text);
  const escaped = text.replaceAll('"', '""');
  return quote ? '"' + escaped + '"' : text;
}

export function exportRows(rows) {
  const lines = ["id,note,tail"];
  for (const { id, note, tail } of rows) {
    const cells = [id, note, tail];
    lines.push(cells.map(field).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
