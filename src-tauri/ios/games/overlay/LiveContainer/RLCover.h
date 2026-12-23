// The launch screen's look (src-tauri/ios/LaunchScreen.storyboard): its colour, with the mark in the
// middle. Play and Quit Game both close the app and open it again, and iOS shows that screen between the
// two. What's on the screen turns into it first, so one thing closes and the next opens from the same.
@import UIKit;

static inline UIView *RLCover(UIWindow *window, NSBundle *launcher, double secs) {
    if (!window) return nil;
    UIView *cover = [[UIView alloc] initWithFrame:window.bounds];
    cover.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    cover.backgroundColor = [UIColor colorWithRed:11 / 255. green:18 / 255. blue:32 / 255. alpha:1];
    cover.layer.zPosition = 10000;
    UIImageView *mark = [[UIImageView alloc] initWithImage:[UIImage imageNamed:@"LaunchMark" inBundle:launcher withConfiguration:nil]];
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
