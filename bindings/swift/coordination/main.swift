import Foundation

let bridge = #"import {runLines} from "agentkernel-scheduler/line"; await runLines(process);"#
let task = "9007199254740993"
enum ClientError: Error { case protocolMismatch, failedChild }

@discardableResult
func call(_ role: String, _ want: String, _ op: String, _ request: String, _ fields: String...) throws -> [String] {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = ["node", "--input-type=module", "--eval", bridge, "--", CommandLine.arguments[1], "shop", role]
    let input = Pipe(), output = Pipe()
    process.standardInput = input
    process.standardOutput = output
    var frame: [Any] = [2, op, request, task]
    for field in fields { frame.append(field) }
    var bytes = Data("[2,\"hello\"]\n".utf8)
    bytes.append(try JSONSerialization.data(withJSONObject: frame))
    bytes.append(10)
    try process.run()
    try input.fileHandleForWriting.write(contentsOf: bytes)
    try input.fileHandleForWriting.close()
    let data = output.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else { throw ClientError.failedChild }
    let lines = String(decoding: data, as: UTF8.self).split(separator: "\n")
    guard lines.count == 2,
          let hello = try JSONSerialization.jsonObject(with: Data(lines[0].utf8)) as? [Any],
          hello.count == 2, hello[0] as? Int == 2, hello[1] as? String == "ready",
          let response = try JSONSerialization.jsonObject(with: Data(lines[1].utf8)) as? [Any],
          response.count >= 4, response[0] as? Int == 2,
          let values = Array(response.dropFirst()) as? [String],
          values[0] == want, values[1] == request, values[2] == (want == "error" ? "invalid" : task)
    else { throw ClientError.protocolMismatch }
    return Array(values.dropFirst(3))
}

func orderTotal(_ input: String, _ answer: String) -> UInt32? {
    guard let quantity = UInt32(input), String(quantity) == input,
          let price = UInt32(answer), String(price) == answer else { return nil }
    let product = quantity.multipliedReportingOverflow(by: price)
    return product.overflow ? nil : product.partialValue
}

guard CommandLine.arguments.count == 4 else {
    FileHandle.standardError.write(Data("usage: client DATABASE QUANTITY PRICE\n".utf8))
    exit(2)
}
guard orderTotal(CommandLine.arguments[2], CommandLine.arguments[3]) != nil else {
    FileHandle.standardError.write(Data("invalid order\n".utf8))
    exit(2)
}
try call("owner", "applied", "submit", "order", CommandLine.arguments[2])
try call("owner", "duplicate", "submit", "order", CommandLine.arguments[2])
let first = try call("worker", "ready", "read", "first")
let start = try call("worker", "start", "claim", "reserve", first[0])
guard start.count == 3, start[2] == CommandLine.arguments[2] else { throw ClientError.protocolMismatch }
try call("worker", "applied", "ask", "ask", start[0], start[1], "Q", "单价🌲?")
try call("owner", "error", "future", "unsupported")
try call("owner", "error", "reply", "missing", "Q")
let wait = try call("owner", "waiting", "read", "question")
guard wait == ["Q", "单价🌲?"] else { throw ClientError.protocolMismatch }
try call("owner", "applied", "reply", "price", wait[0], CommandLine.arguments[3])
let second = try call("worker", "ready", "read", "next")
let resume = try call("worker", "resume", "claim", "resume", second[0])
guard resume.count == 5, resume[0] == start[0], resume[1] != start[1], resume[2] == start[2],
      resume[3] == wait[0], resume[4] == CommandLine.arguments[3],
      let product = orderTotal(resume[2], resume[4])
else { throw ClientError.protocolMismatch }
let total = String(product)
for disposition in ["applied", "duplicate"] {
    try call("worker", disposition, "commit", "total", resume[0], resume[1], total)
}
let result = try call("owner", "succeeded", "read", "result")
guard result == [total] else { throw ClientError.protocolMismatch }
print(result[0])
