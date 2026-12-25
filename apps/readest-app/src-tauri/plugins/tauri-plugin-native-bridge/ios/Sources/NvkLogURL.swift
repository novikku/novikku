/// An address as it may be logged: scheme, host and path. A link from outside can carry
/// a sign-in answer, in its query or its fragment or as a login before the host.
func nvkLogURL(_ address: String) -> String {
  let kept = address.prefix { $0 != "?" && $0 != "#" }
  guard let colon = kept.firstIndex(of: ":") else { return "(no address)" }
  let scheme = kept[..<colon]
  let rest = kept[kept.index(after: colon)...]
  // `scheme:text`: the text can be anything.
  guard rest.hasPrefix("/") else { return "\(scheme):" }
  guard rest.hasPrefix("//") else { return "\(scheme):\(rest)" }
  let afterSlashes = rest.dropFirst(2)
  let authority = afterSlashes.prefix { $0 != "/" }
  let host = authority.split(separator: "@", omittingEmptySubsequences: false).last ?? ""
  return "\(scheme)://\(host)\(afterSlashes.dropFirst(authority.count))"
}
