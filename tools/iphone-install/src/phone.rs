//! The iPhone or iPad on the cable, through the service Apple's own software on this computer runs
//! (Windows: the Apple Devices app or iTunes; Linux: usbmuxd; a Mac has it).

use idevice::afc::opcode::AfcFopenMode;
use idevice::amfi::AmfiClient;
use idevice::house_arrest::HouseArrestClient;
use idevice::lockdown::LockdownClient;
use idevice::provider::UsbmuxdProvider;
use idevice::usbmuxd::{Connection, UsbmuxdAddr, UsbmuxdConnection, UsbmuxdDevice};
use idevice::{IdeviceError, IdeviceService};
use serde_json::{json, Value};

const LABEL: &str = "RecompLauncher";

fn address() -> UsbmuxdAddr {
    UsbmuxdAddr::from_env_var().unwrap_or_default()
}

/// The device on the cable, or with `wifi` one this computer only sees over the network: enough to
/// renew the app, where a first install needs the cable.
async fn device(wifi: bool) -> Result<Option<UsbmuxdDevice>, IdeviceError> {
    let mut mux = address().connect(1).await?;
    let mut all = mux.get_devices().await?;
    let cable = all.iter().position(|d| d.connection_type == Connection::Usb);
    Ok(cable.or((wifi && !all.is_empty()).then_some(0)).map(|i| all.swap_remove(i)))
}

pub async fn provider(wifi: bool) -> Option<UsbmuxdProvider> {
    Some(device(wifi).await.ok()??.to_provider(address(), LABEL))
}

/// What's plugged in and whether it lets this computer in. Asking makes the iPhone show "Trust This
/// Computer?" the first time.
pub async fn look(wifi: bool) -> Value {
    let device = match device(wifi).await {
        Ok(Some(d)) => d,
        Ok(None) => return Value::Null,
        // Nothing answers: Apple's software isn't on this computer, or isn't running.
        Err(_) => return json!({ "ready": "no-driver" }),
    };
    let provider = device.to_provider(address(), LABEL);
    let Ok(mut lockdown) = LockdownClient::connect(&provider).await else { return Value::Null };
    let mut text = Vec::new();
    for key in ["DeviceName", "ProductVersion", "DeviceClass"] {
        let v = lockdown.get_value(Some(key), None).await.ok();
        text.push(v.and_then(|v| v.as_string().map(str::to_string)).unwrap_or_default());
    }
    json!({ "name": text[0], "ios": text[1], "kind": text[2], "ready": let_in(&device, &mut lockdown).await })
}

async fn let_in(device: &UsbmuxdDevice, lockdown: &mut LockdownClient) -> &'static str {
    let Ok(mut mux) = UsbmuxdConnection::default().await else { return "no-driver" };
    if let Ok(record) = mux.get_pair_record(&device.udid).await {
        match lockdown.start_session(&record).await {
            Ok(_) => return "yes",
            Err(IdeviceError::PasswordProtected) => return "locked",
            // One the iPhone has forgotten: asked again.
            Err(_) => {}
        }
    }
    let Ok(buid) = mux.get_buid().await else { return "trust" };
    match lockdown.pair_once(host_id(&buid), buid, None).await {
        Ok(record) => match record.serialize() {
            Ok(bytes) => match mux.save_pair_record(&device.udid, bytes).await {
                Ok(()) => "yes",
                Err(_) => "trust",
            },
            Err(_) => "trust",
        },
        Err(IdeviceError::PasswordProtected) => "locked",
        Err(IdeviceError::UserDeniedPairing) => "refused",
        Err(_) => "trust",
    }
}

/// This computer's name for itself to the iPhone: the same one each time, so an iPhone that trusted it
/// once doesn't meet a stranger the next time.
fn host_id(buid: &str) -> String {
    buid.to_uppercase()
}

/// Leaves a file in the app's own Documents, before its first start.
pub async fn leave_in_documents(provider: &UsbmuxdProvider, app: &str, name: &str, bytes: &[u8]) -> Result<(), IdeviceError> {
    let mut files = HouseArrestClient::connect(provider).await?.vend_container(app).await?;
    let _ = files.mk_dir("/Documents").await;
    let mut file = files.open(format!("/Documents/{name}"), AfcFopenMode::WrOnly).await?;
    file.write_entire(bytes).await?;
    file.close().await
}

/// Whether Developer Mode is on. When it isn't, its switch is made to show in the iPhone's Settings,
/// where iOS leaves it out until something needs it.
pub async fn developer_mode(provider: &UsbmuxdProvider) -> bool {
    let on = match AmfiClient::connect(provider).await {
        Ok(mut amfi) => amfi.get_developer_mode_status().await.unwrap_or(false),
        Err(_) => false,
    };
    if !on {
        if let Ok(mut amfi) = AmfiClient::connect(provider).await {
            let _ = amfi.reveal_developer_mode_option_in_ui().await;
        }
    }
    on
}

/// Tells the iPhone its owner trusts the app's signer, which saves them the page in Settings that
/// asks the same. Not every iPhone takes it from a computer: false, and the player is shown the page.
pub async fn trust(provider: &UsbmuxdProvider, profile: &str) -> bool {
    match AmfiClient::connect(provider).await {
        Ok(mut amfi) => amfi.trust_app_signer(profile).await.unwrap_or(false),
        Err(_) => false,
    }
}
