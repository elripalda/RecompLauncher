// A test game. Built two ways (build.sh): with its window made by the app itself, as older games and
// ports on SDL 2 do, and by a scene, as newer ones do. It draws with Metal and writes what it sees of
// its surroundings to its own Documents, where the test reads it.
@import UIKit;
@import Metal;
@import QuartzCore;
@import GameController;
@import AVFAudio;
#include <mach-o/dyld.h>

extern NSString *part_says(void);
static NSString *docs(void) { return NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, YES)[0]; }
static void say(NSString *what) {
    NSString *path = [docs() stringByAppendingPathComponent:@"said.txt"];
    NSString *had = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil] ?: @"";
    [[had stringByAppendingFormat:@"%@\n", what] writeToFile:path atomically:YES encoding:NSUTF8StringEncoding error:nil];
}
static id mine(NSString *key) { return [NSBundle.mainBundle objectForInfoDictionaryKey:key]; }

@interface MetalView : UIView
@end
@implementation MetalView
+ (Class)layerClass { return CAMetalLayer.class; }
@end

@interface Page : UIViewController
@property (nonatomic, strong) id<MTLDevice> gpu;
@property (nonatomic, strong) id<MTLCommandQueue> queue;
@property (nonatomic, strong) CADisplayLink *link;
@property (nonatomic, strong) UILabel *label;
@property (nonatomic) int frames;
@end
@implementation Page
- (void)loadView { self.view = [MetalView new]; }
- (void)viewDidLoad {
    [super viewDidLoad];
    self.gpu = MTLCreateSystemDefaultDevice();
    self.queue = [self.gpu newCommandQueue];
    CAMetalLayer *layer = (CAMetalLayer *)self.view.layer;
    layer.device = self.gpu;
    layer.pixelFormat = MTLPixelFormatBGRA8Unorm;
    self.label = [UILabel new];
    self.label.numberOfLines = 0;
    self.label.textColor = UIColor.blackColor;
    self.label.text = [NSString stringWithFormat:@"%@\n%@", mine(@"CFBundleDisplayName"), NSBundle.mainBundle.bundleIdentifier];
    [self.view addSubview:self.label];
    self.link = [CADisplayLink displayLinkWithTarget:self selector:@selector(draw)];
    [self.link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}
- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    CGSize size = self.view.bounds.size;
    ((CAMetalLayer *)self.view.layer).drawableSize = CGSizeMake(size.width * 2, size.height * 2);
    self.label.frame = CGRectMake(70, 160, size.width - 140, 120);
}
- (UIInterfaceOrientationMask)supportedInterfaceOrientations { return [mine(@"TestTurned") boolValue] ? UIInterfaceOrientationMaskLandscape : UIInterfaceOrientationMaskAll; }
- (BOOL)prefersStatusBarHidden { return YES; }
- (void)draw {
    id<CAMetalDrawable> to = ((CAMetalLayer *)self.view.layer).nextDrawable;
    if (!to) return;
    MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = to.texture;
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    pass.colorAttachments[0].clearColor = MTLClearColorMake(1, .55 + .25 * (self.frames % 120) / 120.0, .15, 1);
    id<MTLCommandBuffer> buffer = self.queue.commandBuffer;
    [[buffer renderCommandEncoderWithDescriptor:pass] endEncoding];
    [buffer presentDrawable:to];
    [buffer commit];
    if (++self.frames == 30) say([NSString stringWithFormat:@"drew %@", NSStringFromCGRect(self.view.window.bounds)]);
}
@end

static UIWindow *kept;
static void surroundings(void) {
    char path[4096];
    uint32_t n = sizeof(path);
    _NSGetExecutablePath(path, &n);
    NSUserDefaults *own = NSUserDefaults.standardUserDefaults;
    NSInteger starts = [own integerForKey:@"starts"] + 1;
    [own setInteger:starts forKey:@"starts"];
    say([NSString stringWithFormat:@"start %ld", (long)starts]);
    say([NSString stringWithFormat:@"bundle %@", NSBundle.mainBundle.bundleIdentifier]);
    say([NSString stringWithFormat:@"home %@", NSHomeDirectory()]);
    say([NSString stringWithFormat:@"exe %s", path]);
    say([NSString stringWithFormat:@"resource %@", [NSString stringWithContentsOfFile:[NSBundle.mainBundle pathForResource:@"words" ofType:@"txt"] encoding:NSUTF8StringEncoding error:nil]]);
    say([NSString stringWithFormat:@"part %@", part_says()]);
    say([NSString stringWithFormat:@"pads %lu", (unsigned long)GCController.controllers.count]);
    say([NSString stringWithFormat:@"sound %d", [AVAudioSession.sharedInstance setActive:YES error:nil]]);
    say([NSString stringWithFormat:@"file %@", [NSString stringWithContentsOfFile:[docs() stringByAppendingPathComponent:@"game.rom"] encoding:NSUTF8StringEncoding error:nil] ?: @"none"]);
}
static void begin(UIWindow *window) {
    kept = window;
    window.rootViewController = [Page new];
    [window makeKeyAndVisible];
    surroundings();
    // The test asks for these with a file: there's no hand to tap with.
    [NSTimer scheduledTimerWithTimeInterval:.3 repeats:YES block:^(NSTimer *t) {
        NSString *ask = [docs() stringByAppendingPathComponent:@"do.txt"];
        NSString *what = [NSString stringWithContentsOfFile:ask encoding:NSUTF8StringEncoding error:nil];
        if (!what) return;
        [NSFileManager.defaultManager removeItemAtPath:ask error:nil];
        say([@"do " stringByAppendingString:what]);
        if ([what isEqualToString:@"crash"]) { volatile int *p = NULL; *p = 1; }
        if ([what isEqualToString:@"throw"]) [NSException raise:@"TestError" format:@"thrown by the test game"];
        if ([what isEqualToString:@"exit"]) exit(0);
        if ([what isEqualToString:@"back"]) [NSClassFromString(@"RLGuest") performSelector:NSSelectorFromString(@"goBack")];
    }];
}

@interface Guest : UIResponder <UIApplicationDelegate, UIWindowSceneDelegate>
@property (nonatomic, strong) UIWindow *window;
@end
@implementation Guest
- (BOOL)application:(UIApplication *)app didFinishLaunchingWithOptions:(NSDictionary *)options {
#if !SCENE
    self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    begin(self.window);
#endif
    return YES;
}
- (BOOL)application:(UIApplication *)app openURL:(NSURL *)url options:(NSDictionary *)options { say([@"link " stringByAppendingString:url.absoluteString]); return YES; }
- (void)applicationDidEnterBackground:(UIApplication *)app { say(@"away"); }
- (void)applicationDidBecomeActive:(UIApplication *)app { say(@"active"); }
#if SCENE
- (void)scene:(UIScene *)scene willConnectToSession:(UISceneSession *)session options:(UISceneConnectionOptions *)options {
    self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)scene];
    begin(self.window);
}
- (void)scene:(UIScene *)scene openURLContexts:(NSSet<UIOpenURLContext *> *)urls { say([@"link " stringByAppendingString:urls.anyObject.URL.absoluteString]); }
- (void)sceneDidEnterBackground:(UIScene *)scene { say(@"away"); }
- (void)sceneDidBecomeActive:(UIScene *)scene { say(@"active"); }
#endif
@end

int main(int argc, char *argv[]) {
    @autoreleasepool { return UIApplicationMain(argc, argv, nil, @"Guest"); }
}
