// The launch screen's look (src-tauri/ios/LaunchScreen.storyboard): its colour, with the mark in the
// middle. Play and Quit Game both close the app and open it again, and iOS shows that screen between the
// two. What's on the screen turns into it first, so one thing closes and the next opens from the same.
@import UIKit;

static inline NSString *RLLibrary(NSString *file) {
    NSString *home = getenv("LC_HOME_PATH") ? @(getenv("LC_HOME_PATH")) : NSHomeDirectory();
    return [[home stringByAppendingPathComponent:@"Library"] stringByAppendingPathComponent:file];
}

// The mark, as a file the launcher leaves for the game: with a game on, iOS looks for pictures among the
// game's own.
static inline UIImage *RLMark(void) { return [UIImage imageWithContentsOfFile:RLLibrary(@"rl-mark.png")]; }
static inline void RLKeepMark(void) {
    [UIImagePNGRepresentation([UIImage imageNamed:@"LaunchMark"]) writeToFile:RLLibrary(@"rl-mark.png") atomically:YES];
}

// iOS keeps a picture of an app each time it's left, and opens it with that instead of the launch
// screen: a game came up behind the last one played, and the launcher behind a game, often turned the
// wrong way. Said right before the app closes and opens again.
static inline void RLForgetPicture(void) {
    [NSFileManager.defaultManager removeItemAtPath:RLLibrary(@"SplashBoard/Snapshots") error:nil];
    [UIApplication.sharedApplication ignoreSnapshotOnNextApplicationLaunch];
}

static inline UIView *RLCover(UIWindow *window, double secs) {
    if (!window) return nil;
    UIView *cover = [[UIView alloc] initWithFrame:window.bounds];
    cover.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    cover.backgroundColor = [UIColor colorWithRed:11 / 255. green:18 / 255. blue:32 / 255. alpha:1];
    cover.layer.zPosition = 10000;
    UIImageView *mark = [[UIImageView alloc] initWithImage:RLMark()];
    mark.contentMode = UIViewContentModeScaleAspectFit;
    mark.bounds = CGRectMake(0, 0, 112, 112);
    mark.center = CGPointMake(CGRectGetMidX(cover.bounds), CGRectGetMidY(cover.bounds));
    mark.autoresizingMask = UIViewAutoresizingFlexibleLeftMargin | UIViewAutoresizingFlexibleRightMargin | UIViewAutoresizingFlexibleTopMargin | UIViewAutoresizingFlexibleBottomMargin;
    [cover addSubview:mark];
    [window addSubview:cover];
    if (secs <= 0) return cover;
    cover.alpha = 0;
    [UIView animateWithDuration:secs animations:^{ cover.alpha = 1; }];
    return cover;
}
