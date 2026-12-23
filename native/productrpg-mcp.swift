// Посредник между агентом и открытым приложением: строки stdin уходят в сокет, ответы — в stdout.
// Приложение закрыто или доступ выключен — на приветствие и список инструментов отвечает сам, из mcp.json, а вызов объясняет, что сделать.
// Агент запускает его на весь чат, поэтому обрыв связи не конец: следующий запрос подключится снова.
import Foundation

typealias Object = [String: Any]
let meta = "io.modelcontextprotocol/"
/// Версия обмена с приложением. Посредник живёт до конца чата и после обновления говорит уже с новой программой.
let exchange = 1

let args = CommandLine.arguments
/// Папку данных узнаём по имени приложения, внутри которого лежим. В несобранном приложении имени нет: путь даёт конфиг.
let socketPath: String? = {
  if args.count == 3, args[1] == "--socket" { return args[2] }
  guard args.count == 1, let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String else { return nil }
  return "\(NSHomeDirectory())/Library/Application Support/\(name)/agents/mcp.sock"
}()
guard let socketPath, let file = Bundle.main.resourceURL?.appendingPathComponent("mcp.json"),
  let data = try? Data(contentsOf: file), let ready = (try? JSONSerialization.jsonObject(with: data)) as? Object
else {
  FileHandle.standardError.write(Data("productrpg-mcp: запускайте из приложения ProductRPG или с --socket <путь>\n".utf8))
  exit(2)
}
signal(SIGPIPE, SIG_IGN)

func object(_ v: Any?) -> Object { v as? Object ?? [:] }
func parse(_ d: Data) -> Object? { (try? JSONSerialization.jsonObject(with: d)) as? Object }
/// Номер запроса строкой: 1 и "1" — разные номера.
func key(_ id: Any) -> String { id is String ? "s\(id)" : "n\(id)" }

/// `lock` бережёт связь и список запросов, `out` — целость строк в stdout. Под `lock` не пишем никуда:
/// пока одна сторона не читает, вторая должна читать, иначе обе встанут.
let lock = NSLock()
let out = NSLock()
var link: Int32 = -1
/// Оборванное подключение закрывает тот же поток, что в него пишет: иначе номер достался бы чужому файлу посреди записи.
var dead: Int32 = -1
var client: Any = NSNull()
/// Запросы, на которые приложение ещё не ответило.
var waiting: [String: Object] = [:]
/// Сколько потоков ещё отвечают на потерянное: до них не выходим.
var closing = 0

func write(_ to: Int32, _ data: Data) -> Bool {
  data.withUnsafeBytes { p in
    var sent = 0
    while sent < data.count {
      let n = Darwin.write(to, p.baseAddress! + sent, data.count - sent)
      if n < 0 && errno == EINTR { continue }
      if n <= 0 { return false }
      sent += n
    }
    return true
  }
}
func pack(_ message: Object) -> Data { ((try? JSONSerialization.data(withJSONObject: message, options: [.withoutEscapingSlashes])) ?? Data()) + [10] }
func say(_ line: Data) {
  out.lock()
  _ = write(1, line)
  out.unlock()
}
func eachLine(_ from: Int32, _ job: (Data) -> Void) {
  var rest = Data()
  var buffer = [UInt8](repeating: 0, count: 65536)
  while true {
    let n = read(from, &buffer, buffer.count)
    if n < 0 && errno == EINTR { continue }
    if n <= 0 { return }
    // Перевод строки ищем только в новом: длинная строка приходит сотнями кусков.
    var start = 0
    for i in 0..<n where buffer[i] == 10 {
      rest.append(contentsOf: buffer[start..<i])
      // Поток живёт весь чат: без пула разобранные строки копились бы до конца.
      if !rest.isEmpty { autoreleasepool { job(rest) } }
      rest = Data()
      start = i + 1
    }
    rest.append(contentsOf: buffer[start..<n])
  }
}

/// Ответ без приложения. Правила те же, что в `src/mcp/protocol.ts`. `cut` — запрос приложению уже ушёл, а ответа не дождались.
func answerAlone(_ m: Object, cut: Bool = false) {
  guard let id = m["id"], !(id is NSNull), let method = m["method"] as? String else { return }
  func reply(_ r: Object) { say(pack(["jsonrpc": "2.0", "id": id, "result": r])) }
  func refuse(_ code: Int, _ message: String, _ data: Object? = nil) {
    var e: Object = ["code": code, "message": message]
    if let data { e["data"] = data }
    say(pack(["jsonrpc": "2.0", "id": id, "error": e]))
  }
  let params = object(m["params"]), about = object(params["_meta"])
  let modern = method == "server/discover" || about.keys.contains { $0.hasPrefix(meta) }
  if modern {
    guard let version = about[meta + "protocolVersion"] as? String, about[meta + "clientCapabilities"] is Object else { return refuse(-32602, "Missing required _meta: \(meta)protocolVersion, \(meta)clientCapabilities") }
    let known = ready["versions"] as? [String] ?? []
    if version != known.first { return refuse(-32022, "Unsupported protocol version", ["supported": known, "requested": version]) }
  }
  let era = modern ? "modern" : "legacy"
  if method == "tools/call" {
    // Действие могло выполниться: «закрыта, повторите» было бы неправдой.
    let acts = cut && (ready["acts"] as? [String] ?? []).contains(params["name"] as? String ?? "")
    return reply(object(object(ready[acts ? "cut" : "closed"])[era]))
  }
  guard var r = object(ready[era])[method] as? Object else { return refuse(-32601, "Method not found: \(method)") }
  if method == "initialize", let v = params["protocolVersion"] as? String, (ready["versions"] as? [String] ?? []).dropFirst().contains(v) { r["protocolVersion"] = v }
  reply(r)
}

/// Подключение к приложению; если его ещё нет — новое. Зовёт только поток, который читает stdin.
func connected() -> Int32? {
  lock.lock()
  let now = link
  if dead >= 0 { close(dead); dead = -1 }
  lock.unlock()
  if now >= 0 { return now }
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  let path = Array(socketPath.utf8)
  guard path.count < MemoryLayout.size(ofValue: address.sun_path) else { return nil }
  withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: path) }
  let s = socket(AF_UNIX, SOCK_STREAM, 0)
  guard s >= 0 else { return nil }
  let done = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(s, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
  let hello: Object = ["exchange": exchange, "cwd": FileManager.default.currentDirectoryPath, "client": client]
  guard done == 0, write(s, pack(["jsonrpc": "2.0", "method": "notifications/productrpg/hello", "params": hello])) else { close(s); return nil }
  lock.lock()
  link = s
  lock.unlock()
  Thread.detachNewThread {
    eachLine(s) { line in
      say(line + [10])
      if let id = parse(line)?["id"] {
        lock.lock()
        waiting[key(id)] = nil
        lock.unlock()
      }
    }
    // Приложение закрылось посреди работы: без ответа агент ждал бы до своего предела.
    // Закрываем и свою сторону: иначе приложение держало бы место за нами до следующего запроса.
    // Именно запись: чтение уже закончено, и macOS отказала бы закрыть обе разом.
    shutdown(s, SHUT_WR)
    lock.lock()
    link = -1
    dead = s
    closing += 1
    let lost = waiting.values
    waiting = [:]
    lock.unlock()
    lost.forEach { answerAlone($0, cut: true) }
    lock.lock()
    closing -= 1
    lock.unlock()
  }
  return s
}

eachLine(0) { line in
  let m = parse(line)
  if m?["method"] as? String == "initialize" { client = object(m?["params"])["clientInfo"] ?? NSNull() }
  if let s = connected() {
    lock.lock()
    // Связь могла оборваться только что: тогда ждать ответа уже некому.
    let alive = link == s
    if alive, let m, m["method"] != nil, let id = m["id"] { waiting[key(id)] = m }
    if m?["method"] as? String == "notifications/cancelled", let gone = object(m?["params"])["requestId"] { waiting[key(gone)] = nil }
    lock.unlock()
    if alive {
      // Не дописали — рвём сами: на всё, что ждёт, ответит поток чтения.
      if !write(s, line + [10]) { shutdown(s, SHUT_RDWR) }
      return
    }
  }
  if let m { answerAlone(m) } else { say(pack(["jsonrpc": "2.0", "id": NSNull(), "error": ["code": -32700, "message": "Parse error"]])) }
}
// Запрос могли прислать одной строкой и сразу закрыть ввод: даём приложению договорить.
for _ in 0..<250 {
  lock.lock()
  let done = waiting.isEmpty && closing == 0
  lock.unlock()
  if done { break }
  usleep(20_000)
}
