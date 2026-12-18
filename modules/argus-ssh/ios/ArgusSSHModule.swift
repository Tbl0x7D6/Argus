import ExpoModulesCore
import ArgusTransport
import UIKit

// Retain the picker delegate until the system confirms a copy or cancellation.
private final class ExportDelegate: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
  private var completion: ((Bool) -> Void)?
  init(_ completion: @escaping (Bool) -> Void) {
    self.completion = completion
  }

  private func finish(_ saved: Bool) {
    let notify = completion
    completion = nil
    notify?(saved)
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(!urls.isEmpty)
  }
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish(false)
  }
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(false)
  }
}

public final class ArgusSSHModule: Module {
  private let reads = DispatchQueue(label: "app.argus.ssh", qos: .userInitiated, attributes: .concurrent)
  private let lock = NSLock()
  private var handles = Set<Int32>()
  private var exportDelegate: ExportDelegate?

  public func definition() -> ModuleDefinition {
    Name("ArgusSSH")

    Function("open") { (options: String) -> Int in
      let id = options.withCString { argus_open($0) }
      self.lock.lock()
      self.handles.insert(id)
      self.lock.unlock()
      return Int(id)
    }

    Function("push") { (id: Int, command: String) -> Bool in
      command.withCString { argus_push(Int32(clamping: id), $0) }
    }

    AsyncFunction("read") { (id: Int) -> String? in
      guard let data = argus_read(Int32(clamping: id)) else { return nil }
      defer { argus_free(data) }
      return String(cString: data)
    }.runOnQueue(reads)

    AsyncFunction("exportFile") { [weak self] (local: String, promise: Promise) in
      let source = URL(fileURLWithPath: local).resolvingSymlinksInPath()
      let folder = source.deletingLastPathComponent()
      guard let self, let cache = self.appContext?.config.cacheDirectory,
            folder.deletingLastPathComponent().path == cache.appendingPathComponent("ArgusDownloads").resolvingSymlinksInPath().path,
            UUID(uuidString: folder.lastPathComponent) != nil,
            (try? source.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else {
        promise.reject("ERR_EXPORT_SOURCE", "本地临时文件不可用，请重新下载。")
        return
      }
      guard self.exportDelegate == nil,
            let presenter = self.appContext?.utilities?.currentViewController(),
            presenter.viewIfLoaded?.window != nil, !presenter.isBeingDismissed else {
        promise.reject("ERR_EXPORT_PICKER", "无法打开文件保存窗口，请稍后重试。")
        return
      }
      let picker = UIDocumentPickerViewController(forExporting: [source], asCopy: true)
      let delegate = ExportDelegate { [weak self] saved in
        self?.exportDelegate = nil
        promise.resolve(saved)
      }
      self.exportDelegate = delegate
      picker.modalPresentationStyle = .pageSheet
      picker.delegate = delegate
      picker.presentationController?.delegate = delegate
      presenter.present(picker, animated: true)
    }.runOnQueue(.main)

    Function("close") { (id: Int) in
      let handle = Int32(clamping: id)
      self.lock.lock()
      self.handles.remove(handle)
      self.lock.unlock()
      argus_close(handle)
    }

    OnDestroy {
      self.lock.lock()
      let live = self.handles
      self.handles.removeAll()
      self.lock.unlock()
      for handle in live { argus_close(handle) }
    }
  }
}
