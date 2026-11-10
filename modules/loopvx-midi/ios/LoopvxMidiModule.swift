import CoreAudioKit
import CoreMIDI
import ExpoModulesCore
import UIKit

internal final class MissingViewControllerException: Exception {
  override var reason: String {
    "Could not find the current ViewController"
  }
}

/**
 MIDI output through CoreMIDI, for external instruments (USB and Bluetooth MIDI synths, other apps):
 - `outputs()` lists the destinations as `{ id, name }` (id = CoreMIDI's unique id as a string),
 - `send(outputId, bytes, delayMs)` sends one short message, `delayMs` from now (CoreMIDI times it on the host clock),
 - `showBluetooth()` presents Apple's Bluetooth MIDI picker; a connected device then appears in `outputs()`,
 - the event `onChange` fires when devices come or go.
 Input (listening to controllers) is not implemented.
 */
public class LoopvxMidiModule: Module {
  private var client = MIDIClientRef()
  private var port = MIDIPortRef()
  private var timebase = mach_timebase_info_data_t()

  public func definition() -> ModuleDefinition {
    Name("LoopvxMidi")

    Events("onChange")

    OnCreate {
      mach_timebase_info(&self.timebase)
      self.setUp()
    }

    OnDestroy {
      if self.port != 0 {
        MIDIPortDispose(self.port)
        self.port = 0
      }
      if self.client != 0 {
        MIDIClientDispose(self.client)
        self.client = 0
      }
    }

    Function("outputs") { () -> [[String: String]] in
      self.setUp()
      var list: [[String: String]] = []
      for index in 0..<MIDIGetNumberOfDestinations() {
        let endpoint = MIDIGetDestination(index)
        if endpoint == 0 {
          continue
        }
        list.append(["id": self.uniqueId(endpoint), "name": self.name(endpoint)])
      }
      return list
    }

    Function("send") { (outputId: String, bytes: [Int], delayMs: Double) in
      // Short channel messages only (note on/off, control change): one packet holds them.
      guard !bytes.isEmpty, bytes.count <= 64 else {
        return
      }
      self.setUp()
      guard self.port != 0, let endpoint = self.destination(outputId) else {
        return
      }
      let data = bytes.map { UInt8(truncatingIfNeeded: $0) }
      // Time stamp 0 means "now"; otherwise host ticks (mach_absolute_time).
      var time: MIDITimeStamp = 0
      if delayMs > 0 {
        let nanos = delayMs * 1_000_000
        let ticks = nanos * Double(self.timebase.denom) / Double(max(1, self.timebase.numer))
        time = mach_absolute_time() + UInt64(ticks)
      }
      var list = MIDIPacketList()
      let port = self.port
      withUnsafeMutablePointer(to: &list) { pointer in
        let first = MIDIPacketListInit(pointer)
        _ = MIDIPacketListAdd(pointer, MemoryLayout<MIDIPacketList>.size, first, time, data.count, data)
        MIDISend(port, endpoint, pointer)
      }
    }

    AsyncFunction("showBluetooth") {
      guard let current = self.appContext?.utilities?.currentViewController() else {
        throw MissingViewControllerException()
      }
      let picker = CABTMIDICentralViewController()
      let navigation = UINavigationController(rootViewController: picker)
      picker.navigationItem.rightBarButtonItem = UIBarButtonItem(
        systemItem: .done,
        primaryAction: UIAction { [weak navigation] _ in
          navigation?.dismiss(animated: true)
        }
      )
      navigation.modalPresentationStyle = .pageSheet
      current.present(navigation, animated: true)
    }
    .runOnQueue(.main)
  }

  /// The CoreMIDI client and the output port, created once.
  private func setUp() {
    if client == 0 {
      MIDIClientCreateWithBlock("LOOPVX" as CFString, &client) { [weak self] notification in
        // One "setup changed" follows every added, removed or renamed device.
        if notification.pointee.messageID == .msgSetupChanged {
          self?.sendEvent("onChange", [:])
        }
      }
    }
    if client != 0 && port == 0 {
      MIDIOutputPortCreate(client, "LOOPVX Out" as CFString, &port)
    }
  }

  private func uniqueId(_ endpoint: MIDIEndpointRef) -> String {
    var id: Int32 = 0
    MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyUniqueID, &id)
    return String(id)
  }

  /// The name the user knows the device by ("FM-1 Bluetooth"), else its plain endpoint name.
  private func name(_ endpoint: MIDIEndpointRef) -> String {
    for property in [kMIDIPropertyDisplayName, kMIDIPropertyName] {
      var value: Unmanaged<CFString>?
      if MIDIObjectGetStringProperty(endpoint, property, &value) == noErr, let value = value {
        let text = value.takeRetainedValue() as String
        if !text.isEmpty {
          return text
        }
      }
    }
    return "MIDI"
  }

  private func destination(_ id: String) -> MIDIEndpointRef? {
    for index in 0..<MIDIGetNumberOfDestinations() {
      let endpoint = MIDIGetDestination(index)
      if endpoint != 0 && uniqueId(endpoint) == id {
        return endpoint
      }
    }
    return nil
  }
}
