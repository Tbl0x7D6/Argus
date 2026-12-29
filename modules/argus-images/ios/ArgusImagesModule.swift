import ExpoModulesCore
import ImageIO
import UIKit
import UniformTypeIdentifiers

private let maxBytes = 8 * 1024 * 1024

// Downsample before decoding camera originals. Drawing just the oriented pixels
// also keeps EXIF (including location) out of the outgoing attachment.
private func imageData(_ url: URL) -> Data? {
  autoreleasepool {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let pixels = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 3072
          ] as CFDictionary) else { return nil }
    let image = UIImage(cgImage: pixels)
    let png = CGImageSourceGetType(source) as String? == UTType.png.identifier
    if (png || [.first, .last, .premultipliedFirst, .premultipliedLast].contains(pixels.alphaInfo)),
       let data = image.pngData(), data.count <= maxBytes {
      return data
    }
    return image.jpegData(compressionQuality: 0.9)
  }
}

private func readImages(_ providers: [NSItemProvider], completion: @escaping ([String: Any]) -> Void) {
  guard providers.count <= 12 else { return completion(["error": "count"]) }
  var images: [String] = []
  var bytes = 0
  func next() {
    guard images.count < providers.count else { return completion(["data": images]) }
    // The provider only grants access to this temporary URL inside its callback.
    providers[images.count].loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
      guard let data = url.flatMap(imageData) else { return completion(["error": "read"]) }
      bytes += data.count
      guard bytes <= maxBytes else { return completion(["error": "size"]) }
      images.append(data.base64EncodedString())
      next()
    }
  }
  next()
}

private func clipboardImages() -> [NSItemProvider] {
  UIPasteboard.general.itemProviders.filter {
    $0.hasItemConformingToTypeIdentifier(UTType.image.identifier)
  }
}

public final class ArgusImagesModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ArgusImages")

    AsyncFunction("readPhoto") { [weak self] (uri: URL) -> String? in
      guard uri.isFileURL, let cache = self?.appContext?.config.cacheDirectory,
            uri.resolvingSymlinksInPath().path.hasPrefix(cache.resolvingSymlinksInPath().path + "/")
      else { return nil }
      return imageData(uri)?.base64EncodedString()
    }

    AsyncFunction("readClipboardImages") { (promise: Promise) in
      readImages(clipboardImages()) { result in promise.resolve(result) }
    }.runOnQueue(.main)

    View(ImagePasteView.self) {
      Events("onImagePaste")
    }
  }
}

// Only the composer opts in. UIKit still handles strings, selection, and undo.
final class ImagePasteView: ExpoView, UITextPasteDelegate {
  let onImagePaste = EventDispatcher()
  private weak var input: UITextView?

  // A plain UITextView can decline the paste command even with a paste delegate.
  // Handle it on the next responder without enabling rich-text editing.
  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    if action == #selector(paste(_:)) {
      return input?.isFirstResponder == true && input?.isEditable == true && UIPasteboard.general.hasImages
    }
    return super.canPerformAction(action, withSender: sender)
  }

  override func paste(_ sender: Any?) {
    receive(clipboardImages())
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard input == nil, let text = findInput(in: self) else { return }
    input = text
    let config = UIPasteConfiguration(forAccepting: NSString.self)
    config.addAcceptableTypeIdentifiers([UTType.image.identifier])
    text.pasteConfiguration = config
    text.pasteDelegate = self
  }

  private func findInput(in view: UIView) -> UITextView? {
    if let text = view as? UITextView { return text }
    for child in view.subviews {
      if let text = findInput(in: child) { return text }
    }
    return nil
  }

  override func willRemoveSubview(_ subview: UIView) {
    if let text = input, text.isDescendant(of: subview) {
      text.pasteDelegate = nil
      text.pasteConfiguration = nil
      input = nil
    }
    super.willRemoveSubview(subview)
  }

  func textPasteConfigurationSupporting(_ target: UITextPasteConfigurationSupporting,
                                         transform item: UITextPasteItem) {
    let provider = item.itemProvider
    guard provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) else {
      item.setDefaultResult()
      return
    }
    item.setNoResult()
    receive([provider])
  }

  private func receive(_ providers: [NSItemProvider]) {
    onImagePaste(["pending": true])
    readImages(providers) { [weak self, weak input] result in
      DispatchQueue.main.async {
        guard let self, let input, input === self.input else { return }
        self.onImagePaste(result)
      }
    }
  }
}
