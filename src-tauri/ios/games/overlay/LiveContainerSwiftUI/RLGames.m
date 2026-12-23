// RecompLauncher's games, kept and started inside the launcher. The launcher's Swift side
// (plugins/ios-games) calls `run` by name, so nothing here is linked into the app: an app built
// without these frameworks still starts, and hands its games to AltStore or SideStore.
//
// Where things are, in the launcher's own Documents (LiveContainer's layout):
//   Applications/<game>.app      the game, patched and signed so iOS loads it in this app
//   Data/Application/<game>      its own home folder: Documents, Library, its saves
// <game> is the launcher's id for it. A new version replaces the first and never the second.

@import UIKit;
@import UniformTypeIdentifiers;
@import Security;
#import "LCAppInfo.h"
#import "LCUtils.h"
#import "../LiveContainer/LCSharedUtils.h"
#import "../LiveContainer/RLCover.h"

typedef void (^RLDone)(NSDictionary *answer, NSString *error);
typedef void (^RLStep)(NSDictionary *step);

// Fixed words: the launcher has a sentence for each (src/ios_games.rs), in every language.
static NSString *const kNoApp = @"no-app";
static NSString *const kOldSystem = @"old-ios";
static NSString *const kNotIPhone = @"not-iphone";
static NSString *const kLocked = @"locked";
static NSString *const kNoCert = @"no-certificate";
static NSString *const kBadCert = @"bad-certificate";
static NSString *const kSign = @"sign";
static NSString *const kFiles = @"files";
static NSString *const kCancelled = @"cancelled";

static NSString *home(void) {
    const char *kept = getenv("LC_HOME_PATH");
    return kept ? @(kept) : NSHomeDirectory();
}
static NSString *apps(void) { return [home() stringByAppendingPathComponent:@"Documents/Applications"]; }
static NSString *appOf(NSString *game) { return [[apps() stringByAppendingPathComponent:game] stringByAppendingPathExtension:@"app"]; }
static NSString *homeOf(NSString *game) { return [[home() stringByAppendingPathComponent:@"Documents/Data/Application"] stringByAppendingPathComponent:game]; }
static NSString *launchFile(void) { return [home() stringByAppendingPathComponent:@"Library/rl-launch.plist"]; }
static NSString *sessionFile(void) { return [home() stringByAppendingPathComponent:@"Library/rl-session.plist"]; }
static NSString *linkFile(void) { return [home() stringByAppendingPathComponent:@"Library/rl-link.txt"]; }
// There from Play until the game starts (lc.patch): without it the next start is the launcher.
static NSString *playFile(void) { return [home() stringByAppendingPathComponent:@"Library/rl-play"]; }

// A game's id is a folder's name here: letters, numbers, dots, dashes and underscores.
static NSString *safe(id game) {
    if (![game isKindOfClass:NSString.class] || ![game length] || [game length] > 120 || [game hasPrefix:@"."]) return nil;
    NSMutableCharacterSet *ok = [NSMutableCharacterSet characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-"];
    return [game rangeOfCharacterFromSet:ok.invertedSet].location == NSNotFound ? game : nil;
}

static unsigned long long sizeOf(NSString *dir) {
    unsigned long long n = 0;
    NSArray *keys = @[NSURLIsRegularFileKey, NSURLFileSizeKey];
    for (NSURL *file in [NSFileManager.defaultManager enumeratorAtURL:[NSURL fileURLWithPath:dir] includingPropertiesForKeys:keys options:0 errorHandler:nil]) {
        NSDictionary *v = [file resourceValuesForKeys:keys error:nil];
        if ([v[NSURLIsRegularFileKey] boolValue]) n += [v[NSURLFileSizeKey] unsignedLongLongValue];
    }
    return n;
}

#if TARGET_OS_SIMULATOR
// A Mac's simulator only loads what says it was built for one. The files of a game made for an
// iPhone run there too once they say so: that's how the tests play the games players get.
static void forSimulator(NSString *app) {
    for (NSString *name in [NSFileManager.defaultManager enumeratorAtPath:app]) {
        const char *path = [app stringByAppendingPathComponent:name].fileSystemRepresentation;
        FILE *file = fopen(path, "rb");
        if (!file) continue;
        uint32_t magic = 0;
        BOOL read = fread(&magic, sizeof(magic), 1, file) == 1;
        fclose(file);
        if (!read || (magic != MH_MAGIC_64 && magic != FAT_CIGAM)) continue;
        LCParseMachO(path, false, ^(const char *at, struct mach_header_64 *header, int fd, void *filePtr, uint64_t size) {
            if (header->magic != MH_MAGIC_64) return;
            struct load_command *part = (struct load_command *)(header + 1);
            for (uint32_t i = 0; i < header->ncmds; i++, part = (void *)part + part->cmdsize) {
                struct build_version_command *built = (void *)part;
                if (part->cmd == LC_BUILD_VERSION && built->platform == PLATFORM_IOS) built->platform = PLATFORM_IOSSIMULATOR;
            }
        });
    }
}
#endif

static UIViewController *topPage(void) {
    UIWindow *window = nil;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:UIWindowScene.class]) continue;
        for (UIWindow *w in ((UIWindowScene *)scene).windows) if (w.isKeyWindow || !window) window = w;
    }
    UIViewController *page = window.rootViewController;
    while (page.presentedViewController && !page.presentedViewController.isBeingDismissed) page = page.presentedViewController;
    return page;
}

// The day iOS stops opening the launcher itself unless it's signed again before then: a store's
// signature with a free Apple ID lasts 7 days, one with a paid account a year. It's in the profile
// the app was signed with, a property list with a signature wrapped around it.
static NSDate *opensUntil(void) {
    NSString *path = [NSBundle.mainBundle pathForResource:@"embedded" ofType:@"mobileprovision"];
    NSData *file = path ? [NSData dataWithContentsOfFile:path] : nil;
    if (!file) return nil;
    NSRange all = NSMakeRange(0, file.length);
    NSRange from = [file rangeOfData:[@"<?xml" dataUsingEncoding:NSUTF8StringEncoding] options:0 range:all];
    NSRange to = [file rangeOfData:[@"</plist>" dataUsingEncoding:NSUTF8StringEncoding] options:NSDataSearchBackwards range:all];
    if (from.location == NSNotFound || to.location == NSNotFound || NSMaxRange(to) <= from.location) return nil;
    NSData *list = [file subdataWithRange:NSMakeRange(from.location, NSMaxRange(to) - from.location)];
    NSDictionary *profile = [NSPropertyListSerialization propertyListWithData:list options:0 format:nil error:nil];
    NSDate *day = [profile isKindOfClass:NSDictionary.class] ? profile[@"ExpirationDate"] : nil;
    return [day isKindOfClass:NSDate.class] ? day : nil;
}

// Which of the two stores is on this iPhone, when it's only one of them.
static NSString *onlyStore(void) {
    __block NSMutableArray *here = [NSMutableArray array];
    dispatch_sync(dispatch_get_main_queue(), ^{
        for (NSArray *store in @[@[@"altstore", @"altstore-classic://"], @[@"sidestore", @"sidestore://"]]) {
            if ([UIApplication.sharedApplication canOpenURL:[NSURL URLWithString:store[1]]]) [here addObject:store[0]];
        }
    });
    return here.count == 1 ? here[0] : @"";
}

@interface RLGames : NSObject <UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate>
@property (nonatomic, copy) void (^picked)(NSArray<NSURL *> *files);
@end

@implementation RLGames

// One picker at a time, kept here while it's on the screen.
static RLGames *picking;

+ (void)run:(NSString *)cmd args:(NSDictionary *)args step:(RLStep)step done:(RLDone)done {
    NSLog(@"[RL] games: %@", cmd);
    if (![args isKindOfClass:NSDictionary.class]) args = @{};
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        @try {
            if ([cmd isEqualToString:@"status"]) return done([self status:args], nil);
            if ([cmd isEqualToString:@"check"]) return [self check:done];
            if ([cmd isEqualToString:@"ask"]) return [self ask:args done:done];
            if ([cmd isEqualToString:@"keep"]) return [self keep:args done:done];
            if ([cmd isEqualToString:@"pick"]) return [self pick:args done:done];
            if ([cmd isEqualToString:@"forget"]) { [LCUtils keepCertificate:nil password:nil]; return done(@{}, nil); }
            if ([cmd isEqualToString:@"install"]) return [self install:args step:step done:done];
            if ([cmd isEqualToString:@"remove"]) return [self remove:args done:done];
            if ([cmd isEqualToString:@"list"]) return done(@{ @"games": [self list] }, nil);
            if ([cmd isEqualToString:@"launch"]) return [self launch:args step:step done:done];
            if ([cmd isEqualToString:@"files"]) return [self files:args done:done];
            if ([cmd isEqualToString:@"show"]) return [self show:args done:done];
            done(nil, @"unknown");
        } @catch (NSException *e) {
            NSLog(@"[RL] games: %@ stopped: %@ %@", cmd, e.name, e.reason);
            done(nil, [NSString stringWithFormat:@"%@: %@", e.name, e.reason]);
        }
    });
}

#pragma mark Ready or not

// Whether games can be signed here, and what happened to the last one played. What happened is
// told once: the files that say so are cleared as they're read.
+ (NSDictionary *)status:(NSDictionary *)args {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSUserDefaults *own = NSUserDefaults.standardUserDefaults;
    NSMutableDictionary *out = [NSMutableDictionary dictionary];
    NSData *cert = LCUtils.certificateData;
    // Kept from before the launcher was deleted and installed again: the keychain outlives an app.
    if (cert && !LCSharedUtils.certificatePassword) [LCUtils keepCertificate:cert password:LCUtils.certificatePassword];
    out[@"certificate"] = cert ? @YES : @NO;
    NSDate *until = cert ? LCUtils.certificateExpires : nil;
    if (until) out[@"until"] = @((long long)until.timeIntervalSince1970);
    NSDate *opens = opensUntil();
    if (opens) out[@"opens"] = @((long long)opens.timeIntervalSince1970);
    Store store = LCUtils.store;
    out[@"store"] = store == SideStore ? @"sidestore" : store == AltStore ? @"altstore" : @"";
    NSString *team = LCSharedUtils.teamIdentifier ?: @"";
    out[@"team"] = team;
    // A store puts the team after the app's ID. With that and just one store here, it's the likely
    // one, and the player can say otherwise. Signed on a computer the ID stays as it was: having
    // AltStore on the phone says nothing then, so the player is asked.
    BOOL byStore = team.length && [NSBundle.mainBundle.bundleIdentifier hasSuffix:[@"." stringByAppendingString:team]];
    if (store == Unknown && byStore) out[@"guess"] = onlyStore();
    if (![args[@"last"] boolValue]) return out;

    NSString *error = [own stringForKey:@"error"];
    [own removeObjectForKey:@"error"];
    if ([own boolForKey:@"SigningInProgress"]) {
        [own removeObjectForKey:@"SigningInProgress"];
        out[@"signing"] = @YES;
    }
    NSDictionary *launch = [NSDictionary dictionaryWithContentsOfFile:launchFile()];
    NSDictionary *session = [NSDictionary dictionaryWithContentsOfFile:sessionFile()];
    [fm removeItemAtPath:launchFile() error:nil];
    [fm removeItemAtPath:sessionFile() error:nil];
    if (launch[@"game"]) {
        // The game writes where it is as it goes (RLGuest). One that was on the screen when it
        // stopped didn't stop on its own accord, and one that wrote nothing never got going.
        NSString *state = session[@"state"] ?: @"none";
        NSMutableDictionary *last = [@{
            @"game": launch[@"game"],
            @"started": launch[@"at"] ?: @0,
            @"played": session[@"played"] ?: @0,
            @"ended": session[@"last"] ?: @0,
            @"state": state,
        } mutableCopy];
        if (error.length) last[@"error"] = error;
        out[@"last"] = last;
    } else if (error.length) {
        out[@"error"] = error;
    }
    NSString *link = [NSString stringWithContentsOfFile:linkFile() encoding:NSUTF8StringEncoding error:nil];
    [fm removeItemAtPath:linkFile() error:nil];
    if (link.length) out[@"link"] = link;
    return out;
}

// Signs a small library and asks iOS whether it takes it.
+ (void)check:(RLDone)done {
    if (!LCUtils.certificateData) return done(@{ @"ok": @NO, @"why": kNoCert }, nil);
    [LCUtils validateJITLessSetupWithCompletionHandler:^(BOOL success, NSError *error) {
#if TARGET_OS_SIMULATOR
        // A Mac's simulator has no such rule, and its answer means nothing.
        success = error == nil;
#endif
        NSLog(@"[RL] games: signing %@ %@", success ? @"works" : @"doesn't work", error.localizedDescription ?: @"");
        done(success ? @{ @"ok": @YES } : @{ @"ok": @NO, @"why": kBadCert, @"detail": error.localizedDescription ?: @"" }, nil);
    }];
}

// Asks AltStore or SideStore for the certificate it signed the launcher with. The store asks the
// player first, and answers with a link back to the launcher (`keep`).
+ (void)ask:(NSDictionary *)args done:(RLDone)done {
    NSString *store = [args[@"store"] isEqual:@"sidestore"] ? @"sidestore" : @"altstore-classic";
    NSString *back = [NSString stringWithFormat:@"%@://certificate?cert=$(BASE64_CERT)&password=$(PASSWORD)", LCUtils.appUrlScheme];
    NSCharacterSet *plain = [NSCharacterSet characterSetWithCharactersInString:@"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
    NSURL *url = [NSURL URLWithString:[NSString stringWithFormat:@"%@://certificate?callback_template=%@", store, [back stringByAddingPercentEncodingWithAllowedCharacters:plain]]];
    // Only opened, for the player to refresh the launcher there.
    if ([args[@"open"] boolValue]) url = [NSURL URLWithString:[store stringByAppendingString:@"://"]];
    dispatch_async(dispatch_get_main_queue(), ^{
        [UIApplication.sharedApplication openURL:url options:@{} completionHandler:^(BOOL success) { done(@{ @"ok": @(success) }, nil); }];
    });
}

+ (void)keep:(NSDictionary *)args done:(RLDone)done {
    NSString *text = [args[@"cert"] isKindOfClass:NSString.class] ? args[@"cert"] : @"";
    // A link's + can arrive as a space, and - and _ stand in for + and / in links.
    text = [[[text stringByReplacingOccurrencesOfString:@" " withString:@"+"] stringByReplacingOccurrencesOfString:@"-" withString:@"+"] stringByReplacingOccurrencesOfString:@"_" withString:@"/"];
    while (text.length % 4) text = [text stringByAppendingString:@"="];
    NSData *data = [[NSData alloc] initWithBase64EncodedString:text options:NSDataBase64DecodingIgnoreUnknownCharacters];
    NSLog(@"[RL] games: a certificate of %lu letters came in, %lu bytes", (unsigned long)text.length, (unsigned long)data.length);
    [self keepData:data password:args[@"password"] done:done];
}

+ (void)keepData:(NSData *)data password:(NSString *)pass done:(RLDone)done {
    if (![pass isKindOfClass:NSString.class]) pass = @"";
    NSString *team = data.length ? [LCUtils getCertTeamIdWithKeyData:data password:pass] : nil;
    if (!team && data.length) {
        // Older tools read a password's ü as the two bytes it's made of, and lock the file with those.
        NSString *bytes = [[NSString alloc] initWithData:[pass dataUsingEncoding:NSUTF8StringEncoding] encoding:NSISOLatin1StringEncoding];
        team = [LCUtils getCertTeamIdWithKeyData:data password:bytes];
        if (team) pass = bytes;
    }
    if (!team) return done(@{ @"ok": @NO, @"why": @"password" }, nil);
#if !TARGET_OS_SIMULATOR
    // iOS only loads what the launcher's own team signed.
    NSString *own = LCSharedUtils.teamIdentifier;
    if (own.length && ![own isEqualToString:team]) return done(@{ @"ok": @NO, @"why": @"team" }, nil);
#endif
    [LCUtils keepCertificate:data password:pass];
    [self check:done];
}

// A certificate from Files, for a launcher signed on a computer with a developer's own. Its
// password is typed in iOS's own box and never reaches the page.
+ (void)pick:(NSDictionary *)args done:(RLDone)done {
    NSMutableArray *types = [NSMutableArray arrayWithObject:UTTypePKCS12];
    UTType *pfx = [UTType typeWithFilenameExtension:@"pfx"];
    if (pfx) [types addObject:pfx];
    [self pickFiles:types many:NO then:^(NSArray<NSURL *> *files) {
        if (!files.count) return done(nil, kCancelled);
        BOOL open = [files[0] startAccessingSecurityScopedResource];
        NSData *data = [NSData dataWithContentsOfURL:files[0]];
        if (open) [files[0] stopAccessingSecurityScopedResource];
        if (!data) return done(nil, kFiles);
        dispatch_async(dispatch_get_main_queue(), ^{
            NSString *(^word)(NSString *, NSString *) = ^NSString *(NSString *key, NSString *plain) { return [args[key] isKindOfClass:NSString.class] ? args[key] : plain; };
            UIAlertController *box = [UIAlertController alertControllerWithTitle:word(@"title", @"Certificate Password") message:word(@"text", @"") preferredStyle:UIAlertControllerStyleAlert];
            [box addTextFieldWithConfigurationHandler:^(UITextField *field) { field.secureTextEntry = YES; }];
            __weak UIAlertController *weak = box;
            [box addAction:[UIAlertAction actionWithTitle:word(@"cancel", @"Cancel") style:UIAlertActionStyleCancel handler:^(UIAlertAction *a) { done(nil, kCancelled); }]];
            UIAlertAction *use = [UIAlertAction actionWithTitle:word(@"ok", @"Use Certificate") style:UIAlertActionStyleDefault handler:^(UIAlertAction *a) {
                NSString *pass = weak.textFields.firstObject.text ?: @"";
                dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{ [self keepData:data password:pass done:done]; });
            }];
            [box addAction:use];
            box.preferredAction = use;
            [topPage() presentViewController:box animated:YES completion:nil];
        });
    }];
}

#pragma mark Get and remove

// `dir`: the game's .ipa, already unpacked by the launcher, inside the launcher's own folders.
// The game is patched and signed there, then moved into place: a new version that can't be signed
// leaves the one the player has as it was.
+ (void)install:(NSDictionary *)args step:(RLStep)step done:(RLDone)done {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *game = safe(args[@"game"]);
    NSString *payload = [args[@"dir"] stringByAppendingPathComponent:@"Payload"];
    if (!game) return done(nil, @"unknown");
    if (!LCUtils.certificateData) return done(nil, kNoCert);
    NSString *app = nil;
    for (NSString *name in [fm contentsOfDirectoryAtPath:payload error:nil]) if ([name.pathExtension isEqualToString:@"app"]) app = [payload stringByAppendingPathComponent:name];
    NSDictionary *plist = app ? [NSDictionary dictionaryWithContentsOfFile:[app stringByAppendingPathComponent:@"Info.plist"]] : nil;
    NSString *exec = plist[@"CFBundleExecutable"];
    if (!exec.length || ![fm fileExistsAtPath:[app stringByAppendingPathComponent:exec]]) return done(nil, kNoApp);
    NSString *least = [plist[@"MinimumOSVersion"] isKindOfClass:NSString.class] ? plist[@"MinimumOSVersion"] : @"0";
    if ([least compare:UIDevice.currentDevice.systemVersion options:NSNumericSearch] == NSOrderedDescending) return done(nil, [NSString stringWithFormat:@"%@ %@", kOldSystem, least]);

    // Nothing in these runs inside another app: widgets, watch apps and the store's own seals.
    for (NSString *part in @[@"PlugIns", @"Extensions", @"Watch", @"SC_Info", @"_CodeSignature", @"embedded.mobileprovision"]) [fm removeItemAtPath:[app stringByAppendingPathComponent:part] error:nil];

#if TARGET_OS_SIMULATOR
    forSimulator(app);
#endif
    LCAppInfo *info = [[LCAppInfo alloc] initWithBundlePath:app];
    NSString *name = [args[@"name"] isKindOfClass:NSString.class] ? args[@"name"] : game;
    info.relativeBundlePath = [game stringByAppendingPathExtension:@"app"];
    // Its files are asked for as the launcher, which is who iOS knows, so iOS's own file browser opens.
    info.fixFilePickerNew = YES;
    // iOS treats the game as it would on its own: by the tools it was built with, not the launcher's.
    info.spoofSDKVersion = YES;
    info.dataUUID = game;
    info.containerInfo = @[@{ @"folderName": game, @"name": name }];
    info.installationDate = NSDate.date;

    dispatch_queue_t queue = dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0);
    __block dispatch_source_t tick = nil;
    [info patchExecAndSignIfNeedWithCompletionHandler:^(bool success, NSString *why) {
#if TARGET_OS_SIMULATOR
        if ([why isEqualToString:@"lc.signer.latestCertificateInvalidErr"]) success = true;
#endif
        dispatch_async(queue, ^{
            if (tick) dispatch_source_cancel(tick);
            if (!success) {
                NSLog(@"[RL] games: %@ isn't signed: %@", game, why);
                if ([why containsString:@"encrypted"]) return done(nil, kLocked);
                if ([why isEqualToString:@"lc.signer.noCertificateFoundErr"]) return done(nil, kNoCert);
                if ([why isEqualToString:@"lc.signer.latestCertificateInvalidErr"]) return done(nil, kBadCert);
                return done(nil, [NSString stringWithFormat:@"%@: %@", kSign, why ?: @""]);
            }
            if (info.is32bit) return done(nil, kNotIPhone);
            NSError *error = [self place:app as:game info:info];
            if (error) return done(nil, [NSString stringWithFormat:@"%@: %@", kFiles, error.localizedDescription]);
            done(@{
                @"bundle": plist[@"CFBundleIdentifier"] ?: @"",
                @"version": plist[@"CFBundleShortVersionString"] ?: plist[@"CFBundleVersion"] ?: @"",
                @"title": info.displayName ?: name,
                @"path": appOf(game),
                @"home": homeOf(game),
                @"size": @(sizeOf(appOf(game))),
            }, nil);
        });
    } progressHandler:^(NSProgress *progress) {
        tick = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, queue);
        dispatch_source_set_timer(tick, DISPATCH_TIME_NOW, NSEC_PER_SEC / 5, NSEC_PER_SEC / 20);
        dispatch_source_set_event_handler(tick, ^{ if (step) step(@{ @"phase": @"sign", @"done": @(progress.completedUnitCount), @"total": @(progress.totalUnitCount) }); });
        dispatch_resume(tick);
    } forceSign:YES];
}

+ (NSError *)place:(NSString *)app as:(NSString *)game info:(LCAppInfo *)info {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSError *error = nil;
    NSString *to = appOf(game), *old = [to stringByAppendingString:@".old"];
    if (![fm createDirectoryAtPath:apps() withIntermediateDirectories:YES attributes:nil error:&error]) return error;
    // The games come back with Get: they aren't worth their size in the iPhone's backups. Their
    // saves are.
    NSURL *folder = [NSURL fileURLWithPath:apps()];
    [folder setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];
    [fm removeItemAtPath:old error:nil];
    BOOL had = [fm fileExistsAtPath:to];
    if (had && ![fm moveItemAtPath:to toPath:old error:&error]) return error;
    if (![fm moveItemAtPath:app toPath:to error:&error]) {
        if (had) [fm moveItemAtPath:old toPath:to error:nil];
        return error;
    }
    [fm removeItemAtPath:old error:nil];
    [info setBundlePath:to];

    NSString *own = homeOf(game);
    for (NSString *part in @[@"Documents", @"Library/Caches", @"Library/Preferences", @"SystemData"]) {
        if (![fm createDirectoryAtPath:[own stringByAppendingPathComponent:part] withIntermediateDirectories:YES attributes:nil error:&error]) return error;
    }
    NSString *about = [own stringByAppendingPathComponent:@"LCContainerInfo.plist"];
    if (![fm fileExistsAtPath:about]) [@{ @"appIdentifier": info.bundleIdentifier, @"name": game, @"keychainGroupId": @0, @"isolateAppGroup": @YES } writeToFile:about atomically:YES];
    // Tweaks holds the link that lets each game find the launcher's part in it (LCBootstrap).
    [fm createDirectoryAtPath:[home() stringByAppendingPathComponent:@"Documents/Tweaks"] withIntermediateDirectories:YES attributes:nil error:nil];
    return nil;
}

+ (void)remove:(NSDictionary *)args done:(RLDone)done {
    NSFileManager *fm = NSFileManager.defaultManager;
    NSString *game = safe(args[@"game"]);
    if (!game) return done(nil, @"unknown");
    NSError *error = nil;
    if ([fm fileExistsAtPath:appOf(game)] && ![fm removeItemAtPath:appOf(game) error:&error]) return done(nil, [NSString stringWithFormat:@"%@: %@", kFiles, error.localizedDescription]);
    if ([args[@"data"] boolValue]) [fm removeItemAtPath:homeOf(game) error:nil];
    done(@{ @"left": @([fm fileExistsAtPath:homeOf(game)]) }, nil);
}

+ (NSArray *)list {
    NSMutableArray *out = [NSMutableArray array];
    for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:apps() error:nil]) {
        NSString *path = [apps() stringByAppendingPathComponent:name];
        if (![name.pathExtension isEqualToString:@"app"] || ![NSFileManager.defaultManager fileExistsAtPath:[path stringByAppendingPathComponent:@"LCAppInfo.plist"]]) continue;
        LCAppInfo *info = [[LCAppInfo alloc] initWithBundlePath:path];
        [out addObject:@{ @"game": name.stringByDeletingPathExtension, @"bundle": info.bundleIdentifier, @"version": info.version, @"title": info.displayName }];
    }
    return out;
}

#pragma mark Play

// iOS closes the launcher and opens it again as the game: one app at a time is what an iPhone
// gives one icon. The next start without a game picked is the launcher.
+ (void)launch:(NSDictionary *)args step:(RLStep)step done:(RLDone)done {
    NSString *game = safe(args[@"game"]);
    if (!game || ![NSFileManager.defaultManager fileExistsAtPath:[appOf(game) stringByAppendingPathComponent:@"LCAppInfo.plist"]]) return done(nil, kNoApp);
    LCAppInfo *info = [[LCAppInfo alloc] initWithBundlePath:appOf(game)];
    // Signed again only when iOS no longer takes what it has: a renewed certificate, or a launcher
    // whose way of patching changed.
    [info patchExecAndSignIfNeedWithCompletionHandler:^(bool success, NSString *why) {
#if TARGET_OS_SIMULATOR
        if ([why isEqualToString:@"lc.signer.latestCertificateInvalidErr"]) success = true;
#endif
        if (!success) return done(nil, [why isEqualToString:@"lc.signer.noCertificateFoundErr"] ? kNoCert : [why isEqualToString:@"lc.signer.latestCertificateInvalidErr"] ? kBadCert : [NSString stringWithFormat:@"%@: %@", kSign, why ?: @""]);
        NSMutableDictionary *note = [@{ @"game": game, @"at": @((long long)NSDate.date.timeIntervalSince1970) } mutableCopy];
        for (NSString *key in @[@"name", @"back", @"hint", @"link"]) if ([args[key] isKindOfClass:NSString.class]) note[key] = args[key];
        // The menu over the game: its words, and how long the game had been played before.
        if ([args[@"menu"] isKindOfClass:NSDictionary.class]) note[@"menu"] = args[@"menu"];
        if ([args[@"total"] isKindOfClass:NSNumber.class]) note[@"total"] = args[@"total"];
        [NSFileManager.defaultManager removeItemAtPath:sessionFile() error:nil];
        [note writeToFile:launchFile() atomically:YES];
        RLKeepMark();
        NSUserDefaults *own = NSUserDefaults.standardUserDefaults;
        [own removeObjectForKey:@"error"];
        [own setObject:[game stringByAppendingPathExtension:@"app"] forKey:@"selected"];
        [own setObject:game forKey:@"selectedContainer"];
        [own synchronize];
        [game writeToFile:playFile() atomically:YES encoding:NSUTF8StringEncoding error:nil];
        done(@{ @"ok": @YES }, nil);
        if ([args[@"stay"] boolValue]) return;
        // Long enough for the page to draw the game's cover over itself, which then turns into the
        // launch screen iOS opens the game with.
        dispatch_queue_t main = dispatch_get_main_queue();
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 450 * NSEC_PER_MSEC), main, ^{
            RLCover(topPage().view.window, .22);
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 280 * NSEC_PER_MSEC), main, ^{
                RLForgetPicture();
                [LCSharedUtils launchToGuestAppWithClassicMode:0];
            });
            // iOS never answered: the game is picked, so the next tap on the launcher's icon starts it.
            dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 6 * NSEC_PER_SEC), main, ^{ exit(0); });
        });
    } progressHandler:^(NSProgress *progress) {
        if (step) step(@{ @"phase": @"sign", @"done": @0, @"total": @(progress.totalUnitCount) });
    } forceSign:NO];
}

#pragma mark A game's files

+ (void)pickFiles:(NSArray<UTType *> *)types many:(BOOL)many then:(void (^)(NSArray<NSURL *> *))then {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (picking) return then(@[]);
        picking = [RLGames new];
        picking.picked = then;
        UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:types asCopy:NO];
        picker.allowsMultipleSelection = many;
        picker.delegate = picking;
        picker.presentationController.delegate = picking;
        [topPage() presentViewController:picker animated:YES completion:nil];
    });
}

- (void)end:(NSArray<NSURL *> *)files {
    void (^then)(NSArray<NSURL *> *) = self.picked;
    self.picked = nil;
    if (picking == self) picking = nil;
    if (then) dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{ then(files); });
}
- (void)documentPicker:(UIDocumentPickerViewController *)picker didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls { [self end:urls]; }
- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)picker { [self end:@[]]; }
- (void)presentationControllerDidDismiss:(UIPresentationController *)controller { [self end:@[]]; }

// Copies what the player picks into the game's own Documents, where a game looks for the files it
// asks for. A file with the same name is replaced.
+ (void)files:(NSDictionary *)args done:(RLDone)done {
    NSString *game = safe(args[@"game"]);
    if (!game) return done(nil, @"unknown");
    NSString *to = [homeOf(game) stringByAppendingPathComponent:@"Documents"];
    [self pickFiles:@[UTTypeItem, UTTypeFolder] many:YES then:^(NSArray<NSURL *> *files) {
        if (!files.count) return done(nil, kCancelled);
        NSFileManager *fm = NSFileManager.defaultManager;
        [fm createDirectoryAtPath:to withIntermediateDirectories:YES attributes:nil error:nil];
        NSMutableArray *names = [NSMutableArray array];
        __block NSString *why = nil;
        for (NSURL *file in files) {
            BOOL open = [file startAccessingSecurityScopedResource];
            NSError *error = nil;
            // Waits for one that's still in iCloud.
            [[[NSFileCoordinator alloc] initWithFilePresenter:nil] coordinateReadingItemAtURL:file options:NSFileCoordinatorReadingWithoutChanges error:&error byAccessor:^(NSURL *from) {
                NSError *copying = nil;
                NSString *dest = [to stringByAppendingPathComponent:from.lastPathComponent], *part = [dest stringByAppendingString:@".rlpart"];
                [fm removeItemAtPath:part error:nil];
                if ([fm copyItemAtPath:from.path toPath:part error:&copying]) {
                    [fm removeItemAtPath:dest error:nil];
                    if ([fm moveItemAtPath:part toPath:dest error:&copying]) [names addObject:from.lastPathComponent];
                }
                if (copying) { why = copying.localizedDescription; [fm removeItemAtPath:part error:nil]; }
            }];
            if (error) why = error.localizedDescription;
            if (open) [file stopAccessingSecurityScopedResource];
        }
        if (!names.count) return done(nil, [NSString stringWithFormat:@"%@: %@", kFiles, why ?: @""]);
        done(@{ @"names": names, @"missed": @(files.count - names.count) }, nil);
    }];
}

// The game's folder in the Files app.
+ (void)show:(NSDictionary *)args done:(RLDone)done {
    NSString *game = safe(args[@"game"]);
    if (!game) return done(nil, @"unknown");
    NSString *dir = [homeOf(game) stringByAppendingPathComponent:@"Documents"];
    NSString *path = [dir stringByAddingPercentEncodingWithAllowedCharacters:NSCharacterSet.URLPathAllowedCharacterSet];
    NSURL *url = [NSURL URLWithString:[@"shareddocuments://" stringByAppendingString:path]];
    dispatch_async(dispatch_get_main_queue(), ^{
        [UIApplication.sharedApplication openURL:url options:@{} completionHandler:^(BOOL success) { done(@{ @"ok": @(success) }, nil); }];
    });
}

@end
