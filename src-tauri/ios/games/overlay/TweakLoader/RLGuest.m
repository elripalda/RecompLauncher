// RecompLauncher's part in a running game: the way back to the launcher, how long it was played,
// and whether it ended by itself. Loaded into each game with LiveContainer's own parts.
//
// iOS gives the launcher and the game one icon between them. While a game is on, tapping that icon
// brings the game back, so the game then shows a button for the launcher for a few seconds.

@import UIKit;
@import Darwin;
@import ObjectiveC.message;
#import <notify.h>
#import "../LiveContainer/LCSharedUtils.h"
#import "../LiveContainer/RLCover.h"
#import "../LiveContainer/utils.h"
#import "RLGuest.h"

static NSDictionary *launch;
static NSString *sessionPath, *linkPath;
static double played, since;
static BOOL left, over, telling;
// Which way the game has the screen (UIInterfaceOrientation), for the launcher to come back that way.
static NSInteger way;
static UIView *shown;

static double now(void) { return NSDate.date.timeIntervalSince1970; }

// Where the game is, for the launcher's next start (RLGames status).
static void note(NSString *state) {
    if (!launch || over) return;
    static NSString *last;
    if (![last isEqualToString:state]) NSLog(@"[RL] %@: %@", launch[@"game"], last = state);
    double sum = played + (since ? now() - since : 0);
    [@{ @"state": state, @"played": @((long long)sum), @"last": @((long long)now()), @"way": @(way) } writeToFile:sessionPath atomically:YES];
}

static void lookAtWay(void) {
    UIInterfaceOrientation is = RLGuest.window.windowScene.interfaceOrientation;
    if (is != UIInterfaceOrientationUnknown) way = is;
}

static void hide(UIView *view) {
    if (!view) return;
    if (shown == view) shown = nil;
    [UIView animateWithDuration:.28 animations:^{
        view.alpha = 0;
        view.transform = CGAffineTransformMakeTranslation(0, -18);
    } completion:^(BOOL done) { [view removeFromSuperview]; }];
}

// A small pill of iOS's own glass at the top of the game. A line of its own in the game's window
// and not a window: a second window would answer for the game which way the screen may turn.
static void show(NSString *text, BOOL button, double secs) {
    UIWindow *window = RLGuest.window;
    if (!window || !text.length) return;
    [shown removeFromSuperview];

    UIVisualEffect *glass = nil;
#if __IPHONE_OS_VERSION_MAX_ALLOWED >= 260000
    if (@available(iOS 26.0, *)) {
        UIGlassEffect *effect = [UIGlassEffect new];
        effect.interactive = button;
        glass = effect;
    }
#endif
    UIVisualEffectView *pill = [[UIVisualEffectView alloc] initWithEffect:glass ?: [UIBlurEffect effectWithStyle:UIBlurEffectStyleSystemMaterialDark]];
    pill.overrideUserInterfaceStyle = UIUserInterfaceStyleDark;
    pill.layer.cornerRadius = 23;
    pill.layer.cornerCurve = kCACornerCurveContinuous;
    pill.clipsToBounds = YES;
    pill.translatesAutoresizingMaskIntoConstraints = NO;

    UIImage *mark = RLMark();
    UIImageView *icon = [[UIImageView alloc] initWithImage:mark];
    icon.contentMode = UIViewContentModeScaleAspectFit;
    icon.hidden = !mark;
    UILabel *label = [UILabel new];
    label.text = text;
    label.textColor = UIColor.whiteColor;
    label.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];
    // As many lines as it takes: cut short, the hint loses the part that says what to do.
    label.numberOfLines = button ? 1 : 0;
    label.textAlignment = NSTextAlignmentCenter;
    UIStackView *row = [[UIStackView alloc] initWithArrangedSubviews:@[icon, label]];
    row.spacing = 9;
    row.alignment = UIStackViewAlignmentCenter;
    row.userInteractionEnabled = NO;
    row.translatesAutoresizingMaskIntoConstraints = NO;
    [pill.contentView addSubview:row];
    pill.isAccessibilityElement = YES;
    pill.accessibilityLabel = text;
    pill.accessibilityTraits = button ? UIAccessibilityTraitButton : UIAccessibilityTraitStaticText;
    pill.userInteractionEnabled = button;
    if (button) [pill addGestureRecognizer:[[UITapGestureRecognizer alloc] initWithTarget:RLGuest.class action:@selector(goBack)]];

    [window addSubview:pill];
    UILayoutGuide *in = window.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [icon.widthAnchor constraintEqualToConstant:22],
        [icon.heightAnchor constraintEqualToConstant:22],
        [row.leadingAnchor constraintEqualToAnchor:pill.contentView.leadingAnchor constant:18],
        [row.trailingAnchor constraintEqualToAnchor:pill.contentView.trailingAnchor constant:-20],
        [row.topAnchor constraintEqualToAnchor:pill.contentView.topAnchor constant:12],
        [row.bottomAnchor constraintEqualToAnchor:pill.contentView.bottomAnchor constant:-12],
        [pill.centerXAnchor constraintEqualToAnchor:window.centerXAnchor],
        [pill.topAnchor constraintEqualToAnchor:in.topAnchor constant:12],
        [pill.widthAnchor constraintLessThanOrEqualToAnchor:in.widthAnchor constant:-24],
        [pill.heightAnchor constraintGreaterThanOrEqualToConstant:46],
    ]];
    shown = pill;
    pill.alpha = 0;
    pill.transform = CGAffineTransformMakeTranslation(0, -18);
    [UIView animateWithDuration:.42 delay:0 usingSpringWithDamping:.82 initialSpringVelocity:0 options:UIViewAnimationOptionAllowUserInteraction animations:^{
        pill.alpha = 1;
        pill.transform = CGAffineTransformIdentity;
    } completion:nil];
    __weak UIView *weak = pill;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(secs * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{ hide(weak); });
}

// The launch screen goes on over the game's first moments, which are often black, white or turning the
// screen, and then fades into it. On every window the game opens with, from its first frame: many show
// one of their own first. Nil once the game has the screen.
static NSMutableArray<UIView *> *covers;

static void coverNew(UIWindow *window) {
    // Above the status bar are iOS's own: the keyboard, its alerts.
    if (!covers || window.windowLevel >= UIWindowLevelStatusBar || [window isKindOfClass:NSClassFromString(@"UITextEffectsWindow")]) return;
    UIView *cover = RLCover(window, 0);
    cover.userInteractionEnabled = NO;
    // A game that never lets go of the app's main thread still gets the screen.
    CABasicAnimation *anyway = [CABasicAnimation animationWithKeyPath:@"opacity"];
    anyway.fromValue = @1;
    anyway.toValue = @0;
    anyway.beginTime = CACurrentMediaTime() + 8;
    anyway.duration = .35;
    anyway.fillMode = kCAFillModeForwards;
    anyway.removedOnCompletion = NO;
    [cover.layer addAnimation:anyway forKey:@"anyway"];
    [covers addObject:cover];
}

static void uncover(void) {
    NSArray<UIView *> *all = covers;
    covers = nil;
    [UIView animateWithDuration:.35 delay:0 options:UIViewAnimationOptionCurveEaseOut animations:^{
        for (UIView *cover in all) cover.alpha = 0;
    } completion:^(BOOL done) {
        for (UIView *cover in all) [cover removeFromSuperview];
    }];
}

// iOS's own words to an app, said by us: to its scene when it has one, else to the app, and to
// whoever listens for them.
static void tell(SEL app, NSNotificationName appNote, SEL scene, NSNotificationName sceneNote) {
    UIApplication *here = UIApplication.sharedApplication;
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    BOOL told = NO;
    for (UIScene *of in here.connectedScenes) {
        if ([of.delegate respondsToSelector:scene]) {
            ((void (*)(id, SEL, id))objc_msgSend)(of.delegate, scene, of);
            told = YES;
        }
        [center postNotificationName:sceneNote object:of];
    }
    if (!told && [here.delegate respondsToSelector:app]) ((void (*)(id, SEL, id))objc_msgSend)(here.delegate, app, here);
    [center postNotificationName:appNote object:here];
}

@implementation RLGuest

+ (NSDictionary *)launch { return launch; }
+ (double)playing { return since ? played + now() - since : 0; }

+ (UIWindow *)window {
    UIWindow *window = nil;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:UIWindowScene.class]) continue;
        for (UIWindow *w in ((UIWindowScene *)scene).windows) if (!w.hidden && (w.isKeyWindow || !window)) window = w;
    }
    return window;
}

+ (void)tellGame:(RLWhere)where {
    telling = YES;
    if (where == RLPlaying) tell(@selector(applicationDidBecomeActive:), UIApplicationDidBecomeActiveNotification, @selector(sceneDidBecomeActive:), UISceneDidActivateNotification);
    if (where == RLPaused) tell(@selector(applicationWillResignActive:), UIApplicationWillResignActiveNotification, @selector(sceneWillResignActive:), UISceneWillDeactivateNotification);
    if (where == RLLeaving) tell(@selector(applicationDidEnterBackground:), UIApplicationDidEnterBackgroundNotification, @selector(sceneDidEnterBackground:), UISceneDidEnterBackgroundNotification);
    telling = NO;
}

+ (void)say:(NSString *)text { show(text, NO, 2.5); }
+ (void)unsay { [shown removeFromSuperview]; shown = nil; }

+ (void)quit {
    [self tellGame:RLLeaving];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 150 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ [self goBack]; });
}

+ (void)goBack {
    if (over) return;
    NSLog(@"[RL] back to the launcher");
    lookAtWay();
    note(@"quit");
    over = YES;
    RLCover(self.window, .2);
    // Nothing is picked to play, so the app that opens is the launcher.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 260 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        RLForgetPicture();
        [NSClassFromString(@"LCSharedUtils") launchToGuestAppWithClassicMode:0];
    });
}

+ (void)keepLink:(NSURL *)url {
    if (!launch) return;
    [url.absoluteString writeToFile:linkPath atomically:YES encoding:NSUTF8StringEncoding error:nil];
    dispatch_async(dispatch_get_main_queue(), ^{ show(launch[@"back"], YES, 9); });
}

+ (void)active {
    if (telling) return;
    if (!since) since = now();
    note(@"on");
    // The first few times: how to get back. Counted from the game's first moment on the screen, as
    // a big one can take a while to get there.
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        // From when the game answers again: most load on the app's main thread first.
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 500 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ uncover(); });
        if (launch[@"menu"]) [RLPads watch];
        if (![launch[@"hint"] length]) return;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            // With a controller there's a quicker way than leaving the game: its menu.
            if (!left && !shown) show(RLPads.any ? launch[@"menu"][@"padHint"] : launch[@"hint"], NO, 6);
        });
    });
    if (left) {
        left = NO;
        // After the game's own first frame, so it isn't drawn under it.
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 400 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ show(launch[@"back"], YES, 6); });
    }
}

+ (void)inactive {
    if (telling) return;
    [RLMenu drop];
    if (since) played += now() - since;
    since = 0;
    note(@"away");
}

+ (void)away {
    if (telling) return;
    left = YES;
    note(@"away");
}

+ (void)ending { note(@"quit"); }

+ (void)opened:(NSNotification *)window { coverNew(window.object); }

@end

__attribute__((constructor))
static void RLGuestInit(void) {
    if (!NSUserDefaults.lcGuestAppId || !getenv("LC_HOME_PATH")) return;
    NSString *library = [@(getenv("LC_HOME_PATH")) stringByAppendingPathComponent:@"Library"];
    launch = [NSDictionary dictionaryWithContentsOfFile:[library stringByAppendingPathComponent:@"rl-launch.plist"]];
    if (!launch) return;
    sessionPath = [library stringByAppendingPathComponent:@"rl-session.plist"];
    linkPath = [library stringByAppendingPathComponent:@"rl-link.txt"];
    note(@"start");
    covers = [NSMutableArray new];
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:RLGuest.class selector:@selector(active) name:UIApplicationDidBecomeActiveNotification object:nil];
    [center addObserver:RLGuest.class selector:@selector(opened:) name:UIWindowDidBecomeVisibleNotification object:nil];
    [center addObserver:RLGuest.class selector:@selector(inactive) name:UIApplicationWillResignActiveNotification object:nil];
    [center addObserver:RLGuest.class selector:@selector(away) name:UIApplicationDidEnterBackgroundNotification object:nil];
    [center addObserver:RLGuest.class selector:@selector(ending) name:UIApplicationWillTerminateNotification object:nil];
    atexit_b(^{ note(@"quit"); });
    // iOS closes an app in the background, or one that crashed, without a word: what's written
    // here every so often is what the launcher knows of the game then.
    static dispatch_source_t tick;
    tick = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_timer(tick, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC), 15 * NSEC_PER_SEC, NSEC_PER_SEC);
    dispatch_source_set_event_handler(tick, ^{
        if (!since) return;
        lookAtWay();
        note(@"on");
    });
    dispatch_resume(tick);
#if TARGET_OS_SIMULATOR
    // A simulator has no controller to open the menu with: a test says Quit Game this way
    // (tools/ios-sim/play.cjs).
    static int quitting;
    notify_register_dispatch("com.recomplauncher.test.quit", &quitting, dispatch_get_main_queue(), ^(int token) { [RLGuest quit]; });
#endif
}
