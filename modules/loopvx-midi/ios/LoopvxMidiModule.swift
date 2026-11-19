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
 MIDI through CoreMIDI. Output, for external instruments (USB and Bluetooth MIDI synths, other apps):
 - `outputs()` lists the destinations as `{ id, name }` (id = CoreMIDI's unique id as a string),
 - `send(outputId, bytes, delayMs)` sends one short message, `delayMs` from now (this module waits and sends it at its time),
 - `showBluetooth()` presents Apple's Bluetooth MIDI picker; a connected device then appears in `outputs()`,
 - the event `onChange` fires when devices come or go.
 Input, for controllers and remote devices (a keyboard, a Deskimon robot over Bluetooth MIDI):
 - every source is listened to (also ones connected later), `inputs()` lists their names,
 - the event `onMessage` carries the raw bytes of each packet (`{ bytes: [Int] }`; the app splits them into messages).
 */
public class LoopvxMidiModule: Module {
  private var client = MIDIClientRef()
  private var port = MIDIPortRef()
  private var inPort = MIDIPortRef()
  /// Sources already connected to the input port (by CoreMIDI's unique id), so a source is never connected twice.
  private var listening = Set<MIDIUniqueID>()
  private var timebase = mach_timebase_info_data_t()
  /// Messages leave through this queue, in order, at their due time.
  private let sendQueue = DispatchQueue(label: "com.loopvx.midi.send", qos: .userInteractive)

  public func definition() -> ModuleDefinition {
    Name("LoopvxMidi")

    Events("onChange", "onMessage")

    OnCreate {
      mach_timebase_info(&self.timebase)
      self.setUp()
    }

    OnDestroy {
      if self.inPort != 0 {
        MIDIPortDispose(self.inPort)
        self.inPort = 0
      }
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

    Function("inputs") { () -> [String] in
      self.setUp()
      var list: [String] = []
      for index in 0..<MIDIGetNumberOfSources() {
        let endpoint = MIDIGetSource(index)
        if endpoint != 0 {
          list.append(self.name(endpoint))
        }
      }
      return list
    }

    Function("send") { (outputId: String, bytes: [Int], delayMs: Double) in
      // Short channel messages only (note on/off, control change): one packet holds them.
      guard !bytes.isEmpty, bytes.count <= 64 else {
        return
      }
      self.setUp()
      let data = bytes.map { UInt8(truncatingIfNeeded: $0) }
      if delayMs > 1 {
        // The message waits here and goes out at its moment with the time stamp "now". Handing a future time stamp to CoreMIDI would
        // leave the timing to the device's driver, and not every USB / Bluetooth driver keeps it (the notes then never arrive).
        // One serial queue keeps messages with the same due time in order (a note off before the next note on).
        let deadline = DispatchTime.now() + .nanoseconds(Int(delayMs * 1_000_000))
        self.sendQueue.asyncAfter(deadline: deadline) { [weak self] in
          self?.deliver(outputId, data)
        }
      } else {
        self.sendQueue.async { [weak self] in
          self?.deliver(outputId, data)
        }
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

  /// Sends one message to the destination now (time stamp 0).
  private func deliver(_ outputId: String, _ data: [UInt8]) {
    guard port != 0, let endpoint = destination(outputId) else {
      return
    }
    var list = MIDIPacketList()
    let port = self.port
    withUnsafeMutablePointer(to: &list) { pointer in
      let first = MIDIPacketListInit(pointer)
      _ = MIDIPacketListAdd(pointer, MemoryLayout<MIDIPacketList>.size, first, 0, data.count, data)
      MIDISend(port, endpoint, pointer)
    }
  }

  /// The CoreMIDI client and the output port, created once.
  private func setUp() {
    if client == 0 {
      MIDIClientCreateWithBlock("LOOPVX" as CFString, &client) { [weak self] notification in
        // One "setup changed" follows every added, removed or renamed device.
        if notification.pointee.messageID == .msgSetupChanged {
          self?.sendQueue.async {
            self?.connectSources()
          }
          self?.sendEvent("onChange", [:])
        }
      }
    }
    if client != 0 && port == 0 {
      MIDIOutputPortCreate(client, "LOOPVX Out" as CFString, &port)
    }
    if client != 0 && inPort == 0 {
      MIDIInputPortCreateWithBlock(client, "LOOPVX In" as CFString, &inPort) { [weak self] list, _ in
        self?.received(list)
      }
      sendQueue.async { [weak self] in
        self?.connectSources()
      }
    }
  }

  /// Listen to every source that is not connected yet (devices plugged in or paired later come through "setup changed").
  private func connectSources() {
    guard inPort != 0 else {
      return
    }
    var present = Set<MIDIUniqueID>()
    for index in 0..<MIDIGetNumberOfSources() {
      let endpoint = MIDIGetSource(index)
      if endpoint == 0 {
        continue
      }
      var id: MIDIUniqueID = 0
      MIDIObjectGetIntegerProperty(endpoint, kMIDIPropertyUniqueID, &id)
      present.insert(id)
      if !listening.contains(id) && MIDIPortConnectSource(inPort, endpoint, nil) == noErr {
        listening.insert(id)
      }
    }
    // A device that went away is connected again when it comes back.
    listening.formIntersection(present)
  }

  /// The bytes of every packet of an incoming list, handed to the app as they are.
  private func received(_ list: UnsafePointer<MIDIPacketList>) {
    let count = Int(list.pointee.numPackets)
    guard count > 0 else {
      return
    }
    let packetOffset = MemoryLayout<MIDIPacketList>.offset(of: \MIDIPacketList.packet) ?? 4
    let dataOffset = MemoryLayout<MIDIPacket>.offset(of: \MIDIPacket.data) ?? 10
    var packet = UnsafeRawPointer(list).advanced(by: packetOffset).assumingMemoryBound(to: MIDIPacket.self)
    for index in 0..<count {
      let length = Int(packet.pointee.length)
      if length > 0 {
        let data = UnsafeRawPointer(packet).advanced(by: dataOffset).assumingMemoryBound(to: UInt8.self)
        let bytes = UnsafeBufferPointer(start: data, count: length).map { Int($0) }
        sendEvent("onMessage", ["bytes": bytes])
      }
      if index < count - 1 {
        packet = UnsafePointer(MIDIPacketNext(packet))
      }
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
