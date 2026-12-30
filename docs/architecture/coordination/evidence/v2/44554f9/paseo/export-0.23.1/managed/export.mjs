function field(value) {
  const text = String(value ?? "");
  const quote = text.includes(String.fromCharCode(44)) || text.includes(String.fromCharCode(34)) || text.includes(String.fromCharCode(10)) || text.includes(String.fromCharCode(13));
  const escaped = text.replaceAll(String.fromCharCode(34), String.fromCharCode(34) + String.fromCharCode(34));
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
