// LiveContainer's LCUtils, cut to what installing and signing a game needs (LiveContainer is
// AGPL-3.0, https://github.com/LiveContainer/LiveContainer). Its multitasking, its copies of itself
// and its screens aren't in RecompLauncher.
//
// The signing certificate is kept in the keychain, for this device only: LiveContainer keeps it in
// a settings file, which is copied into the iPhone's backups. What LiveContainer reads to know that
// there is one (LCCertificatePassword) only says so.

@import Darwin;
@import MachO;
@import UIKit;
@import UniformTypeIdentifiers;
@import Security;

#import "LCUtils.h"
#import "../../LiveContainer/LCSharedUtils.h"
#import "LCAppInfo.h"
#import "../codesign/CodeSigner.h"
#import "LiveContainerSwiftUI-Swift.h"

static NSString *const kService = @"RecompLauncher games";
static NSString *const kCert = @"certificate";
static NSString *const kPassword = @"certificate password";

static NSUserDefaults *shared(void) {
    return NSUserDefaults.lcSharedDefaults ?: NSUserDefaults.standardUserDefaults;
}

static NSDictionary *item(NSString *name) {
    return @{
        (__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService: kService,
        (__bridge id)kSecAttrAccount: name,
    };
}

// The keychain can be missing (an app signed without its entitlements, as on a simulator): the
// settings file is then the only place.
static void keep(NSString *name, NSData *data) {
    SecItemDelete((__bridge CFDictionaryRef)item(name));
    NSString *file = [@"RLKept " stringByAppendingString:name];
    [shared() removeObjectForKey:file];
    if (!data) return;
    NSMutableDictionary *add = item(name).mutableCopy;
    add[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    add[(__bridge id)kSecValueData] = data;
    if (SecItemAdd((__bridge CFDictionaryRef)add, NULL) != errSecSuccess) [shared() setObject:data forKey:file];
}

static NSData *kept(NSString *name) {
    NSMutableDictionary *ask = item(name).mutableCopy;
    ask[(__bridge id)kSecReturnData] = @YES;
    CFTypeRef out = NULL;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)ask, &out) == errSecSuccess && out) return CFBridgingRelease(out);
    return [shared() dataForKey:[@"RLKept " stringByAppendingString:name]];
}

static NSString *password(void) {
    NSData *data = kept(kPassword);
    return data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : @"";
}

@implementation LCUtils

#pragma mark Certificate & password

+ (NSData *)certificateData {
    return kept(kCert);
}

+ (void)keepCertificate:(NSData *)data password:(NSString *)pass {
    keep(kCert, data);
    keep(kPassword, data ? [pass ?: @"" dataUsingEncoding:NSUTF8StringEncoding] : nil);
    if (data) [shared() setObject:@"kept" forKey:@"LCCertificatePassword"];
    else [shared() removeObjectForKey:@"LCCertificatePassword"];
    [shared() synchronize];
}

+ (NSString *)certificatePassword {
    return password();
}

#pragma mark Code signing

+ (NSProgress *)signAppBundleWithURL:(NSURL *)url completionHandler:(void (^)(BOOL success, NSError *error))completionHandler {
    return [SecuritySigner signWithAppURL:url key:self.certificateData pass:password() completionHandler:completionHandler];
}

+ (NSProgress *)signFilesWithURLs:(NSArray<NSURL *> *)urls completionHandler:(void (^)(BOOL success, NSError *error))completionHandler {
    return [SecuritySigner signWithFileURLs:urls key:self.certificateData pass:password() completionHandler:completionHandler];
}

+ (NSString *)getCertTeamIdWithKeyData:(NSData *)keyData password:(NSString *)pass {
    NSError *error = nil;
    LCCertWrapper *cert = [LCCertWrapper certificateWithPKCS12Data:keyData password:pass error:&error];
    if (!cert) NSLog(@"[RL] games: the certificate doesn't open: %@", error.localizedDescription);
    return cert.organizationalUnit;
}

+ (NSDate *)certificateExpires {
    return [LCCertWrapper certificateWithPKCS12Data:self.certificateData password:password() error:nil].notValidAfter;
}

// Signs a small library with the certificate and asks iOS whether it would load it: the one sure
// way to know that games will start.
+ (void)validateJITLessSetupWithCompletionHandler:(void (^)(BOOL success, NSError *error))completionHandler {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *dir = [NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
    [fm createDirectoryAtPath:dir withIntermediateDirectories:YES attributes:nil error:nil];
    NSString *lib = [dir stringByAppendingPathComponent:@"TestJITLess.dylib"];
    NSError *error = nil;
    if (![fm copyItemAtPath:[NSBundle.mainBundle.bundlePath stringByAppendingPathComponent:@"Frameworks/TestJITLess.dylib"] toPath:lib error:&error]) {
        completionHandler(NO, error);
        return;
    }
    [self signFilesWithURLs:@[[NSURL fileURLWithPath:lib]] completionHandler:^(BOOL success, NSError *signError) {
        BOOL valid = success && checkCodeSignature(lib.fileSystemRepresentation);
        [fm removeItemAtPath:dir error:nil];
        completionHandler(valid, signError);
    }];
}

#pragma mark Setup

// AltStore and SideStore each add a type named after the app they install.
+ (Store)store {
    static Store ans = Unknown;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        NSString *app = NSBundle.mainBundle.bundleIdentifier;
        if ([UTType typeWithIdentifier:[@"io.sidestore.Installed." stringByAppendingString:app]]) ans = SideStore;
        else if ([UTType typeWithIdentifier:[@"io.altstore.Installed." stringByAppendingString:app]]) ans = AltStore;
    });
    return ans;
}

+ (NSString *)appUrlScheme {
    return NSUserDefaults.lcAppUrlScheme;
}

// Only games made for JIT ask for these, and RecompLauncher has none.
+ (BOOL)isTXMScriptRequired { return NO; }
+ (NSString *)base64EncodedUniversalJITScript { return nil; }

@end

#pragma mark Pictures

// LiveContainer draws each app's icon and works out a screen mode for 32-bit apps. The launcher has
// the games' own art and runs none of those, so LCAppInfo finds these empty.
BOOL saveCGImage(CGImageRef image, NSURL *url) { return NO; }
CGImageRef loadCGImageFromURL(NSURL *url) { return NULL; }
NSNumber *LCGetDefaultClassicMode(NSURL *appURL) { return @0; }

@implementation UIImage(LiveContainer)
+ (instancetype)generateIconForBundleURL:(NSURL *)url style:(GeneratedIconStyle)style hasBorder:(BOOL)hasBorder { return nil; }
@end
