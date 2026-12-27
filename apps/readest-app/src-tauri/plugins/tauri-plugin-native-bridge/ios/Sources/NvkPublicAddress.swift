import Foundation

/// What the article clipper's web view may connect to: public addresses only, on every
/// redirect. The same rule as `src-tauri/src/novikku/public_address.rs`, which checks
/// the link itself before the web view is made.
final class NvkPublicAddress {
  static let refused = "Cannot import from a private network URL"
  static let insecure = "This page has no secure address"

  private static let privateNames = [".localhost", ".local", ".internal", ".lan"]
  private static let lookupSeconds: TimeInterval = 3

  private let lookUp: (String) -> [[UInt8]]
  private var known: [String: Bool] = [:]

  /// For a clip that a link from outside the app started.
  private let httpsOnly: Bool

  init(
    httpsOnly: Bool = false,
    lookUp: @escaping (String) -> [[UInt8]] = NvkPublicAddress.addresses
  ) {
    self.httpsOnly = httpsOnly
    self.lookUp = lookUp
  }

  /// Answers on the main queue, once, with why a request is refused or nil, and does not
  /// hold the queue up. Call it there.
  func check(_ url: URL?, answer: @escaping (String?) -> Void) {
    // Only http and https connect to a host; the web view has its own rules for others.
    guard let scheme = url?.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
      return answer(nil)
    }
    let host = NvkPublicAddress.name(url?.host)
    let refusal = httpsOnly && scheme == "http" ? NvkPublicAddress.insecure : nil
    if let allowed = known[host] { return answer(allowed ? refusal : NvkPublicAddress.refused) }
    var answered = false
    let decide = { [weak self] (allowed: Bool) in
      if answered { return }
      answered = true
      self?.known[host] = allowed
      answer(allowed ? refusal : NvkPublicAddress.refused)
    }
    DispatchQueue.global(qos: .userInitiated).async { [lookUp] in
      let allowed = NvkPublicAddress.isPublicHost(host, lookUp: lookUp)
      DispatchQueue.main.async { decide(allowed) }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + NvkPublicAddress.lookupSeconds) {
      decide(false)
    }
  }

  static func name(_ host: String?) -> String {
    var name = (host ?? "").lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    while name.hasSuffix(".") { name.removeLast() }
    return name
  }

  static func isPublicHost(_ host: String, lookUp: (String) -> [[UInt8]]) -> Bool {
    if host.isEmpty { return false }
    let literal = host.contains(":") || host.allSatisfy { $0.isNumber || $0 == "." }
    if !literal {
      if !host.contains(".") || privateNames.contains(where: host.hasSuffix) { return false }
    }
    // An address needs no lookup, and none is made for one.
    let found = lookUp(host)
    return !found.isEmpty && found.allSatisfy { isPublic($0) || (!literal && isFakeIP($0)) }
  }

  /// The addresses of a name, or the address itself, as 4 or 16 bytes.
  static func addresses(of host: String) -> [[UInt8]] {
    var hints = addrinfo()
    hints.ai_socktype = SOCK_STREAM
    var list: UnsafeMutablePointer<addrinfo>?
    guard getaddrinfo(host, nil, &hints, &list) == 0 else { return [] }
    defer { freeaddrinfo(list) }
    var found: [[UInt8]] = []
    var next = list
    while let entry = next {
      if let address = entry.pointee.ai_addr {
        if entry.pointee.ai_family == AF_INET {
          address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
            found.append(withUnsafeBytes(of: $0.pointee.sin_addr) { Array($0) })
          }
        } else if entry.pointee.ai_family == AF_INET6 {
          address.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) {
            found.append(withUnsafeBytes(of: $0.pointee.sin6_addr) { Array($0) })
          }
        }
      }
      next = entry.pointee.ai_next
    }
    return found
  }

  /// What a tunnelling proxy on the device answers for every name.
  private static func isFakeIP(_ ip: [UInt8]) -> Bool {
    ip.count == 4 && ip[0] == 198 && (18...19).contains(ip[1])
  }

  static func isPublic(_ ip: [UInt8]) -> Bool {
    if ip.count == 4 { return isPublicV4(ip) }
    guard ip.count == 16 else { return false }
    let zeros = { (range: Range<Int>) in ip[range].allSatisfy { $0 == 0 } }
    let last = Array(ip[12..<16])
    // IPv4-compatible and IPv4-mapped, `::` and `::1` among them.
    if zeros(0..<10) && ip[10] == ip[11] && (ip[10] == 0 || ip[10] == 0xff) {
      return isPublicV4(last)
    }
    // NAT64 and 6to4 lead to the IPv4 address inside.
    if ip[0] == 0 && ip[1] == 0x64 && ip[2] == 0xff && ip[3] == 0x9b && zeros(4..<12) {
      return isPublicV4(last)
    }
    if ip[0] == 0x20 && ip[1] == 0x02 { return isPublicV4(Array(ip[2..<6])) }
    // Teredo and documentation.
    if ip[0] == 0x20 && ip[1] == 0x01 && (zeros(2..<4) || (ip[2] == 0x0d && ip[3] == 0xb8)) {
      return false
    }
    // Global unicast. Local, link-local, multicast and the rest are outside it.
    return ip[0] & 0xe0 == 0x20
  }

  private static func isPublicV4(_ ip: [UInt8]) -> Bool {
    switch (ip[0], ip[1], ip[2]) {
    case (0, _, _), (10, _, _), (127, _, _), (224..., _, _): return false
    case (100, 64...127, _), (169, 254, _), (172, 16...31, _), (192, 168, _): return false
    case (192, 0, 0), (192, 0, 2), (198, 18...19, _), (198, 51, 100), (203, 0, 113): return false
    default: return true
    }
  }
}
