// What iOS shows while an app that closed itself opens again, and which way of asking gets the launch
// screen there and not the old picture it kept. Red: what it was when it went to the background. Green:
// what it is when it closes itself. Blue: opened again.
@import UIKit; @import Darwin; @import ObjectiveC.message;
static NSString *docs(NSString *n) { return [NSHomeDirectory() stringByAppendingPathComponent:[@"Documents" stringByAppendingPathComponent:n]]; }
static void say(NSString *s) { NSString *p = docs(@"said.txt"); NSString *had = [NSString stringWithContentsOfFile:p encoding:4 error:nil] ?: @""; [[had stringByAppendingFormat:@"%@\n", s] writeToFile:p atomically:YES encoding:4 error:nil]; }
static NSString *board(void) { return [NSHomeDirectory() stringByAppendingPathComponent:@"Library/SplashBoard"]; }
static void list(NSString *when) { NSMutableArray *l = [NSMutableArray new]; for (NSString *f in [NSFileManager.defaultManager enumeratorAtPath:board()]) [l addObject:f]; say([NSString stringWithFormat:@"%@: %@", when, l.count ? [l componentsJoinedByString:@"\n     "] : @"nothing kept"]); }
@interface LSApplicationWorkspace : NSObject + (instancetype)defaultWorkspace; - (void)openApplicationWithBundleIdentifier:(NSString *)b configuration:(id)c completionHandler:(void (^)(BOOL, NSError *))h; @end
@interface NSObject (open) - (void)setFrontBoardOptions:(NSDictionary *)o; @end
@interface Scene : UIResponder <UIWindowSceneDelegate> @property (nonatomic, strong) UIWindow *window; @end
@implementation Scene { int seen; BOOL again; }
- (void)scene:(UIScene *)s willConnectToSession:(UISceneSession *)e options:(UISceneConnectionOptions *)o {
  again = [NSFileManager.defaultManager fileExistsAtPath:docs(@"again")]; [NSFileManager.defaultManager removeItemAtPath:docs(@"again") error:nil];
  if (again) { [NSThread sleepForTimeInterval:1.5]; list(@"opened again"); }
  self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)s]; self.window.rootViewController = [UIViewController new]; self.window.rootViewController.view.backgroundColor = again ? UIColor.blueColor : UIColor.redColor; [self.window makeKeyAndVisible];
}
- (void)sceneDidBecomeActive:(UIScene *)s {
  if (again || ++seen < 2) return;
  self.window.rootViewController.view.backgroundColor = UIColor.greenColor;
  dispatch_after(dispatch_time(0, 2 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ [self close]; });
}
- (void)close {
  int way = atoi(getenv("SNAP") ?: "0"); say([NSString stringWithFormat:@"-- way %d", way]); list(@"kept");
  NSString **key = dlsym(RTLD_DEFAULT, "FBSOpenApplicationOptionKeyLaunchImageName"); say([NSString stringWithFormat:@"key %@", key ? *key : @"none"]);
  if (way & 1) { NSError *e = nil; [NSFileManager.defaultManager removeItemAtPath:[board() stringByAppendingPathComponent:@"Snapshots"] error:&e]; say([NSString stringWithFormat:@"removed: %@", e ?: @"yes"]); list(@"after"); }
  if (way & 2) { [UIApplication.sharedApplication ignoreSnapshotOnNextApplicationLaunch]; [NSThread sleepForTimeInterval:.2]; }
  id c = [NSClassFromString(@"_LSOpenConfiguration") new];
  if (way & 4) [c setFrontBoardOptions:@{ key ? *key : @"__LaunchImage": @"LaunchScreen" }];
  [@"" writeToFile:docs(@"again") atomically:YES encoding:4 error:nil];
  [(LSApplicationWorkspace *)[NSClassFromString(@"LSApplicationWorkspace") defaultWorkspace] openApplicationWithBundleIdentifier:NSBundle.mainBundle.bundleIdentifier configuration:c completionHandler:^(BOOL ok, NSError *e) { kill(getpid(), SIGKILL); }];
}
@end
@interface App : UIResponder <UIApplicationDelegate> @end
@implementation App - (UISceneConfiguration *)application:(UIApplication *)a configurationForConnectingSceneSession:(UISceneSession *)s options:(UISceneConnectionOptions *)o { UISceneConfiguration *c = [[UISceneConfiguration alloc] initWithName:nil sessionRole:s.role]; c.delegateClass = Scene.class; return c; } @end
int main(int c, char **v) { @autoreleasepool { return UIApplicationMain(c, v, nil, @"App"); } }
