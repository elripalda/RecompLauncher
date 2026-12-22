// The test's stand-in for the launcher: the same start (src-tauri/ios/games/main.mm), the same games
// part (RLGames), and in place of the launcher's screens a page that does what a file says. The test
// (test.cjs) writes Documents/ask-<n>.json and reads Documents/answer-<n>.json.
@import UIKit;

@interface NSObject (RLGames)
+ (void)run:(NSString *)cmd args:(NSDictionary *)args step:(void (^)(NSDictionary *))step done:(void (^)(NSDictionary *, NSString *))done;
@end

static NSString *docs(void) { return NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES)[0]; }

@interface Host : UIResponder <UIApplicationDelegate, UIWindowSceneDelegate>
@property (nonatomic, strong) UIWindow *window;
@end

static int next = 1;

@implementation Host
- (BOOL)application:(UIApplication *)app didFinishLaunchingWithOptions:(NSDictionary *)options {
    NSString *path = [NSBundle.mainBundle.privateFrameworksPath stringByAppendingPathComponent:@"LiveContainerSwiftUI.framework"];
    NSError *error = nil;
    BOOL loaded = [[NSBundle bundleWithPath:path] loadAndReturnError:&error];
    for (NSString *name in [NSFileManager.defaultManager contentsOfDirectoryAtPath:docs() error:nil])
        if ([name hasPrefix:@"ask-"] || [name hasPrefix:@"answer-"]) [NSFileManager.defaultManager removeItemAtPath:[docs() stringByAppendingPathComponent:name] error:nil];
    [NSTimer scheduledTimerWithTimeInterval:.2 target:self selector:@selector(look) userInfo:nil repeats:YES];
    // Last: the test asks as soon as it reads this start's number.
    [[NSString stringWithFormat:@"%d loaded=%d %@", getpid(), loaded, error ?: @""] writeToFile:[docs() stringByAppendingPathComponent:@"host-ready.txt"] atomically:YES encoding:NSUTF8StringEncoding error:nil];
    return YES;
}
- (UISceneConfiguration *)application:(UIApplication *)app configurationForConnectingSceneSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    UISceneConfiguration *c = [[UISceneConfiguration alloc] initWithName:nil sessionRole:session.role];
    c.delegateClass = Host.class;
    c.sceneClass = UIWindowScene.class;
    return c;
}
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    UIViewController *page = [UIViewController new];
    page.view.backgroundColor = [UIColor colorWithRed:.04 green:.09 blue:.16 alpha:1];
    UILabel *label = [[UILabel alloc] initWithFrame:CGRectMake(20, 200, 340, 200)];
    label.text = [NSString stringWithFormat:@"The launcher (%d)", getpid()];
    label.numberOfLines = 0;
    label.textColor = UIColor.whiteColor;
    [page.view addSubview:label];
    self.window.rootViewController = page;
    [self.window makeKeyAndVisible];
}
- (void)look {
    NSString *ask = [docs() stringByAppendingPathComponent:[NSString stringWithFormat:@"ask-%d.json", next]];
    NSData *data = [NSData dataWithContentsOfFile:ask];
    NSDictionary *all = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    if (!all) return;
    int n = next++;
    NSMutableArray *steps = [NSMutableArray array];
    [NSClassFromString(@"RLGames") run:all[@"cmd"] args:all[@"args"] step:^(NSDictionary *step) {
        @synchronized (steps) { [steps addObject:step]; }
    } done:^(NSDictionary *answer, NSString *error) {
        NSArray *seen;
        @synchronized (steps) { seen = steps.copy; }
        NSData *out = [NSJSONSerialization dataWithJSONObject:@{ @"answer": answer ?: NSNull.null, @"error": error ?: NSNull.null, @"steps": seen } options:0 error:nil];
        [out writeToFile:[docs() stringByAppendingPathComponent:[NSString stringWithFormat:@"answer-%d.json", n]] atomically:YES];
    }];
}
@end

void start_app(void) {
    char *argv[] = { (char *)"host", NULL };
    UIApplicationMain(1, argv, nil, NSStringFromClass(Host.class));
}
