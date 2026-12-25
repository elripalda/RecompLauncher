//! The GameSir G7 Pro 8K in its HID mode, which the SDL built in here (3.4) has no driver for. On
//! Windows nothing else reads it either: DirectInput could, but stays off (see `pads::init`). Linux
//! has it as a gamepad, which goes silent once a program switches the controller to its extended
//! reports: a game or Steam with SDL's newer driver does, and nothing switches it back.
//!
//! Its reports are read here and handed to SDL as a virtual controller, which only this process
//! sees, so everything past that treats it like any other pad, during a game too. Games can read
//! the controller at the same time: it's opened shared, and nothing is ever sent to it (SDL 3.6's
//! own driver switches its mode).
//!
//! The report layouts are the ones in SDL's `SDL_hidapi_gamesir.c`. This file can go once the
//! launcher's SDL has that driver and it's fine for games too.

use sdl3_sys::everything as sdl;
use std::collections::HashSet;
use std::ffi::CStr;

const VENDOR: u16 = 0x3537;
const PRODUCT: u16 = 0x10B8;

/// Which bit of `State::buttons` each button is.
const BUTTONS: [(u16, sdl::SDL_GamepadButton); 11] = [
    (0x0001, sdl::SDL_GamepadButton::SOUTH),
    (0x0002, sdl::SDL_GamepadButton::EAST),
    (0x0008, sdl::SDL_GamepadButton::WEST),
    (0x0010, sdl::SDL_GamepadButton::NORTH),
    (0x0040, sdl::SDL_GamepadButton::LEFT_SHOULDER),
    (0x0080, sdl::SDL_GamepadButton::RIGHT_SHOULDER),
    (0x0400, sdl::SDL_GamepadButton::BACK),
    (0x0800, sdl::SDL_GamepadButton::START),
    (0x1000, sdl::SDL_GamepadButton::GUIDE),
    (0x2000, sdl::SDL_GamepadButton::LEFT_STICK),
    (0x4000, sdl::SDL_GamepadButton::RIGHT_STICK),
];

/// What the controller says is held.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct State {
    /// From an extended report, which only this file reads.
    extended: bool,
    buttons: u16,
    /// The D-pad: 0 is up, then clockwise to 7. Anything else is let go.
    hat: u8,
    /// In SDL's order: left stick, right stick (Y positive downwards), left and right trigger.
    axes: [i16; sdl::SDL_GAMEPAD_AXIS_COUNT.0 as usize],
}

impl State {
    /// One report, or None for one that isn't about the buttons.
    pub fn read(report: &[u8]) -> Option<State> {
        // The extended reports come with or without their number.
        let report = report.strip_prefix(&[0x43]).unwrap_or(report);
        match *report {
            [0x01, low, high, hat, lx, ly, rx, ry, lt, rt, ..] => Some(State {
                extended: false,
                buttons: u16::from_le_bytes([low, high]),
                hat: hat & 0x0F,
                axes: [lx, ly, rx, ry, lt, rt].map(widen),
            }),
            // These come instead of the ones above once a program asked for them, until the
            // controller is turned off.
            [0xA1, 0xC8, low, high, hat, _, lx, lx2, ly, ly2, rx, rx2, ry, ry2, lt, rt, ..] => Some(State {
                extended: true,
                buttons: u16::from_le_bytes([low, high]),
                // Here 1 is up and 0 is let go.
                hat: (hat & 0x0F).wrapping_sub(1),
                axes: [
                    i16::from_be_bytes([lx, lx2]),
                    flip(i16::from_be_bytes([ly, ly2])),
                    i16::from_be_bytes([rx, rx2]),
                    flip(i16::from_be_bytes([ry, ry2])),
                    widen(lt),
                    widen(rt),
                ],
            }),
            _ => None,
        }
    }

    fn set(&self, joystick: *mut sdl::SDL_Joystick) {
        use sdl::SDL_GamepadButton as B;
        let dpad = [
            (matches!(self.hat, 7 | 0 | 1), B::DPAD_UP),
            (matches!(self.hat, 1..=3), B::DPAD_RIGHT),
            (matches!(self.hat, 3..=5), B::DPAD_DOWN),
            (matches!(self.hat, 5..=7), B::DPAD_LEFT),
        ];
        let buttons = BUTTONS.map(|(bit, button)| (self.buttons & bit != 0, button));
        for (down, button) in buttons.into_iter().chain(dpad) {
            // SAFETY: the joystick is open, on SDL's thread.
            unsafe { sdl::SDL_SetJoystickVirtualButton(joystick, button.0, down) };
        }
        for (axis, value) in self.axes.into_iter().enumerate() {
            // SAFETY: as above.
            unsafe { sdl::SDL_SetJoystickVirtualAxis(joystick, axis as i32, value) };
        }
    }
}

/// 0..255 as SDL's -32768..32767.
fn widen(value: u8) -> i16 {
    (i32::from(value) * 257 - 32768) as i16
}

/// The extended reports have Y positive upwards.
fn flip(value: i16) -> i16 {
    value.saturating_neg()
}

/// The controller, while it's plugged in. Only used on SDL's thread.
#[derive(Default)]
pub struct G7Pro {
    /// SDL's count of plugged and unplugged devices when the controller was last looked for.
    looked: u32,
    devices: Vec<*mut sdl::SDL_hid_device>,
    virtual_pad: Option<(sdl::SDL_JoystickID, *mut sdl::SDL_Joystick)>,
}

impl G7Pro {
    /// Pass on what the controller did since last time.
    pub fn update(&mut self) {
        if self.devices.is_empty() {
            self.look();
        }
        if let Some(state) = self.newest() {
            self.show(state);
        }
    }

    /// Have the virtual controller hold what the real one does, plugging it in the first time.
    pub fn show(&mut self, state: State) {
        // Where the system has the controller as a gamepad, SDL reads its plain reports itself.
        if !state.extended && self.sdl_has_it() {
            self.detach();
            return;
        }
        if self.virtual_pad.is_none() {
            self.virtual_pad = attach();
        }
        if let Some((_, joystick)) = self.virtual_pad {
            state.set(joystick);
        }
    }

    /// Let go of the controller. It's looked for again once something is plugged in or unplugged.
    pub fn close(&mut self) {
        for device in self.devices.drain(..) {
            // SAFETY: opened in `look`, closed once.
            unsafe { sdl::SDL_hid_close(device) };
        }
        self.detach();
    }

    fn detach(&mut self) {
        let Some((id, joystick)) = self.virtual_pad.take() else { return };
        // SAFETY: opened and attached in `attach`, each undone once.
        unsafe {
            sdl::SDL_CloseJoystick(joystick);
            sdl::SDL_DetachVirtualJoystick(id);
        }
    }

    /// Open the controller, if something was plugged in or unplugged since the last look.
    fn look(&mut self) {
        // SAFETY: SDL is running on this thread, as for every call below.
        let count = unsafe { sdl::SDL_hid_device_change_count() };
        if count == self.looked {
            return;
        }
        self.looked = count;
        // SDL lists only the gamepad part of a controller unless it's told otherwise, and the
        // extended reports come from another. Every part is opened: `State::read` skips what isn't
        // about the buttons.
        let only_gamepads = sdl::SDL_HINT_HIDAPI_ENUMERATE_ONLY_CONTROLLERS;
        unsafe { sdl::SDL_SetHint(only_gamepads, c"0".as_ptr()) };
        let found = unsafe { sdl::SDL_hid_enumerate(VENDOR, PRODUCT) };
        unsafe { sdl::SDL_ResetHint(only_gamepads) };
        // Linux lists several parts under one path.
        let mut paths = HashSet::new();
        let mut next = found;
        // SAFETY: a list SDL made, ending in null, whose strings last until it's freed.
        while let Some(info) = unsafe { next.as_ref() } {
            next = info.next;
            if !paths.insert(unsafe { CStr::from_ptr(info.path) }) {
                continue;
            }
            let device = unsafe { sdl::SDL_hid_open_path(info.path) };
            if !device.is_null() {
                self.devices.push(device);
            }
        }
        unsafe { sdl::SDL_hid_free_enumeration(found) };
    }

    /// The last thing the controller said since the last look, if it said anything.
    fn newest(&mut self) -> Option<State> {
        let mut newest = None;
        self.devices.retain(|&device| {
            let mut report = [0u8; 64];
            loop {
                // SAFETY: the device is open, and the buffer as long as said.
                let read = unsafe { sdl::SDL_hid_read_timeout(device, report.as_mut_ptr(), report.len(), 0) };
                if read == 0 {
                    return true;
                }
                if read < 0 {
                    // Unplugged.
                    unsafe { sdl::SDL_hid_close(device) };
                    return false;
                }
                newest = State::read(&report[..read as usize]).or(newest);
            }
        });
        if self.devices.is_empty() {
            self.detach();
            return None;
        }
        newest
    }

    /// Whether SDL has the controller as a gamepad, besides the virtual one here.
    fn sdl_has_it(&self) -> bool {
        let own = self.virtual_pad.map(|(id, _)| id);
        let mut count = 0;
        // SAFETY: SDL makes the list, `count` long, and it's freed once.
        let ids = unsafe { sdl::SDL_GetGamepads(&mut count) };
        if ids.is_null() {
            return false;
        }
        let is_it = |i| unsafe {
            let id = *ids.add(i);
            let same = sdl::SDL_GetGamepadVendorForID(id) == VENDOR && sdl::SDL_GetGamepadProductForID(id) == PRODUCT;
            same && Some(id) != own
        };
        let has_it = (0..count as usize).any(is_it);
        unsafe { sdl::SDL_free(ids.cast()) };
        has_it
    }
}

/// Plug in a virtual controller that SDL takes for the real one.
pub fn attach() -> Option<(sdl::SDL_JoystickID, *mut sdl::SDL_Joystick)> {
    let mut desc = sdl::SDL_VirtualJoystickDesc::default();
    desc.r#type = sdl::SDL_JOYSTICK_TYPE_GAMEPAD.0 as u16;
    desc.vendor_id = VENDOR;
    desc.product_id = PRODUCT;
    desc.naxes = sdl::SDL_GAMEPAD_AXIS_COUNT.0 as u16;
    // Up to the D-pad, which comes last of the buttons used here.
    desc.nbuttons = sdl::SDL_GamepadButton::DPAD_RIGHT.0 as u16 + 1;
    desc.name = c"GameSir G7 Pro 8K".as_ptr();
    // SAFETY: SDL copies the description.
    let id = unsafe { sdl::SDL_AttachVirtualJoystick(&desc) };
    let joystick = unsafe { sdl::SDL_OpenJoystick(id) };
    if joystick.is_null() {
        // SAFETY: SDL ignores an id it doesn't know.
        unsafe { sdl::SDL_DetachVirtualJoystick(id) };
        return None;
    }
    Some((id, joystick))
}

#[cfg(test)]
mod tests {
    use super::*;

    const RESTING: [u8; 10] = [0x01, 0, 0, 0x0F, 0x80, 0x80, 0x80, 0x80, 0, 0];

    fn extended(buttons: [u8; 4], left_y: [u8; 2]) -> Vec<u8> {
        let mut report = vec![0u8; 37];
        report[..3].copy_from_slice(&[0x43, 0xA1, 0xC8]);
        report[3..7].copy_from_slice(&buttons);
        report[9..11].copy_from_slice(&left_y);
        report
    }

    #[test]
    fn a_resting_controller_holds_nothing() {
        let state = State::read(&RESTING).unwrap();
        assert_eq!((state.buttons, state.hat), (0, 0x0F));
    }

    #[test]
    fn a_held_button_is_read() {
        let mut report = RESTING;
        report[2] = 0x08;
        assert_eq!(State::read(&report).unwrap().buttons, 0x0800);
    }

    #[test]
    fn sticks_and_triggers_use_sdls_range() {
        let state = State::read(&[0x01, 0, 0, 0x0F, 0, 255, 0x80, 0x80, 0, 255]).unwrap();
        assert_eq!(state.axes, [-32768, 32767, 128, 128, -32768, 32767]);
    }

    #[test]
    fn a_resting_controller_holds_nothing_in_extended_reports() {
        let state = State::read(&extended([0; 4], [0, 0])).unwrap();
        assert_eq!((state.buttons, state.hat), (0, 255));
    }

    #[test]
    fn the_dpad_reads_the_same_in_extended_reports() {
        // Down is 5 there, and 4 in the plain reports.
        assert_eq!(State::read(&extended([0, 0, 0x05, 0], [0, 0])).unwrap().hat, 4);
    }

    #[test]
    fn stick_up_is_negative_in_extended_reports() {
        assert_eq!(State::read(&extended([0; 4], [0x7F, 0xFF])).unwrap().axes[1], -32767);
    }

    #[test]
    fn stick_down_all_the_way_fits_in_extended_reports() {
        assert_eq!(State::read(&extended([0; 4], [0x80, 0x00])).unwrap().axes[1], 32767);
    }

    #[test]
    fn extended_reports_read_the_same_without_their_number() {
        let report = extended([0x01, 0, 0, 0], [0, 0]);
        assert_eq!(State::read(&report[1..]), State::read(&report));
    }

    #[test]
    fn other_reports_are_skipped() {
        assert_eq!(State::read(&[0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0]), None);
    }

    #[test]
    fn a_report_cut_short_is_skipped() {
        assert_eq!(State::read(&RESTING[..9]), None);
    }
}
