// What a web view hands to iOS to move by itself, and what a controller of Apple's own answers while its getters are quietened.
@import UIKit; @import WebKit; @import GameController; @import ObjectiveC; @import Darwin;
static void say(NSString *s) { FILE *f = fopen(getenv("OUT"), "a"); fprintf(f, "%s\n", s.UTF8String); fclose(f); }
static BOOL taken; static __thread BOOL reading; static int way;
static BOOL apples(void *from) { Dl_info i; return dladdr(from, &i) && i.dli_fname && (strstr(i.dli_fname, "/System/Library/") || strstr(i.dli_fname, "/usr/lib/")); }
static NSMutableDictionary *who;
static void quiet(id el, SEL what, BOOL decimal) {
  static NSMutableSet *done; if (!done) done = [NSMutableSet new];
  Method m = class_getInstanceMethod(object_getClass(el), what); if (!m || [done containsObject:[NSValue valueWithPointer:m]]) return; [done addObject:[NSValue valueWithPointer:m]];
  IMP was = method_getImplementation(m); float (*num)(id, SEL) = (void *)was; BOOL (*yes)(id, SEL) = (void *)was;
  say([NSString stringWithFormat:@"  quiet %@ %@ of %@", NSStringFromClass(object_getClass(el)), NSStringFromSelector(what), @(class_getName(object_getClass(el)))]);
  id b = decimal ? (id)^float(id me) { void *f = __builtin_extract_return_addr(__builtin_return_address(0)); Dl_info i; if (dladdr(f, &i)) { NSString *k = [NSString stringWithFormat:@"%s from %s %s", sel_getName(what), strrchr(i.dli_fname, '/') + 1, i.dli_sname ?: "?"]; @synchronized(who) { who[k] = @([who[k] intValue] + 1); } } return taken && !reading && !(way && apples(f)) ? 0 : num(me, what); }
                 : (id)^BOOL(id me) { void *f = __builtin_extract_return_addr(__builtin_return_address(0)); return taken && !reading && !(way && apples(f)) ? NO : yes(me, what); };
  method_setImplementation(m, imp_implementationWithBlock(b));
}
static void quietAll(GCControllerElement *e) {
  if ([e isKindOfClass:GCControllerButtonInput.class]) { quiet(e, @selector(isPressed), NO); quiet(e, @selector(isTouched), NO); quiet(e, @selector(value), YES); }
  else if ([e isKindOfClass:GCControllerAxisInput.class]) quiet(e, @selector(value), YES);
  else if ([e isKindOfClass:GCControllerDirectionPad.class]) for (id p in @[((GCControllerDirectionPad *)e).up, ((GCControllerDirectionPad *)e).xAxis]) quietAll(p);
}
@interface Page : UIViewController <WKScriptMessageHandler> @end
@implementation Page { WKWebView *web; GCVirtualController *virt; }
- (UIInterfaceOrientationMask)supportedInterfaceOrientations { return UIInterfaceOrientationMaskLandscapeRight; }
- (void)viewDidLoad { [super viewDidLoad]; self.view.backgroundColor = UIColor.blackColor; if (!getenv("PAD")) [self page]; }
- (void)viewDidAppear:(BOOL)a { [super viewDidAppear:a]; static BOOL once; if (!getenv("PAD") || once) return; once = YES; dispatch_after(dispatch_time(0, NSEC_PER_SEC), dispatch_get_main_queue(), ^{ [self pad]; }); }
- (void)page {
  WKWebViewConfiguration *c = [WKWebViewConfiguration new]; [c.userContentController addScriptMessageHandler:self name:@"anims"];
  web = [[WKWebView alloc] initWithFrame:self.view.bounds configuration:c]; web.autoresizingMask = 18; web.scrollView.contentInsetAdjustmentBehavior = 2; [self.view addSubview:web];
  NSURL *u = [NSBundle.mainBundle URLForResource:@"cover" withExtension:@"html"]; [web loadFileURL:u allowingReadAccessToURL:u.URLByDeletingLastPathComponent];
}
- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
  NSMutableArray *out = [NSMutableArray new];
  __block __weak void (^again)(CALayer *); void (^walk)(CALayer *) = ^(CALayer *l) { for (NSString *k in l.animationKeys) { CAAnimation *a = [l animationForKey:k]; [out addObject:[NSString stringWithFormat:@"%@ %@ %.0f ms", NSStringFromClass(a.class), k, a.duration * 1000]]; } CATransform3D t = l.presentationLayer.transform; if (t.m41 > 5 || t.m11 > 1.02) [out addObject:[NSString stringWithFormat:@"at x %.0f scale %.2f", t.m41, t.m11]]; for (CALayer *k in l.sublayers) again(k); }; again = walk; walk(web.layer);
  say([NSString stringWithFormat:@"%.3f %@: %@", CACurrentMediaTime(), m.body, out.count ? [out componentsJoinedByString:@"; "] : @"NOTHING moves by itself"]);
}
- (void)pad {
  who = [NSMutableDictionary new];
  NSArray *sets = @[@[GCInputButtonOptions], @[GCInputButtonOptions]];
  int from = atoi(getenv("PAD")) - 1; NSArray *more = sets[from];
  @try {
    say([NSString stringWithFormat:@"-- trying with %@", more]);
    GCVirtualControllerConfiguration *c = [GCVirtualControllerConfiguration new]; c.elements = [NSSet setWithArray:[@[GCInputButtonA, GCInputButtonB, GCInputLeftThumbstick, GCInputDirectionPad, GCInputRightShoulder] arrayByAddingObjectsFromArray:more]];
    if (@available(iOS 17.0, *)) c.hidden = from;
    say(@"configured"); virt = [[GCVirtualController alloc] initWithConfiguration:c]; say([NSString stringWithFormat:@"made %@", virt]);
    [virt connectWithReplyHandler:^(NSError *e) { say([NSString stringWithFormat:@"virtual controller: %@ %@", e, self->virt.controller]); }];
  } @catch (NSException *e) { say([NSString stringWithFormat:@"threw %@: %@", e.name, e.reason]); }
  dispatch_after(dispatch_time(0, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{ [self tryPad]; });
}
- (NSString *)read:(GCExtendedGamepad *)p { reading = YES; NSString *s = [NSString stringWithFormat:@"stick y %.2f, dpad up %d down %d, A %d", p.leftThumbstick.yAxis.value, p.dpad.up.isPressed, p.dpad.down.isPressed, p.buttonA.isPressed]; reading = NO; NSString *g = [NSString stringWithFormat:@"stick y %.2f, dpad up %d down %d, A %d", p.leftThumbstick.yAxis.value, p.dpad.up.isPressed, p.dpad.down.isPressed, p.buttonA.isPressed]; return [NSString stringWithFormat:@"we read: %@ | the game: %@", s, g]; }
- (void)tryPad {
  GCController *g = GCController.controllers.firstObject ?: virt.controller; GCExtendedGamepad *p = g.extendedGamepad; say([NSString stringWithFormat:@"controllers %lu, %@ %@", GCController.controllers.count, g.class, p.class]); if (!p) return;
  void (^spin)(void) = ^{ [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:.4]]; };
  void (^stick)(CGFloat) = ^(CGFloat y) { if (@available(iOS 17.0, *)) [self->virt setPosition:CGPointMake(0, y) forDirectionPadElement:GCInputLeftThumbstick]; spin(); };
  void (^dpad)(CGFloat) = ^(CGFloat y) { if (@available(iOS 17.0, *)) [self->virt setPosition:CGPointMake(0, y) forDirectionPadElement:GCInputDirectionPad]; spin(); };
  void (^a)(CGFloat) = ^(CGFloat v) { if (@available(iOS 17.0, *)) [self->virt setValue:v forButtonElement:GCInputButtonA]; spin(); };
  void (^all)(NSString *) = ^(NSString *t) { say([@"-- " stringByAppendingString:t]); say([@"at rest      " stringByAppendingString:[self read:p]]);
    stick(-1); say([@"stick down   " stringByAppendingString:[self read:p]]); stick(0); say([@"stick let go " stringByAppendingString:[self read:p]]);
    dpad(-1); say([@"dpad down    " stringByAppendingString:[self read:p]]); dpad(0); say([@"dpad let go  " stringByAppendingString:[self read:p]]);
    a(1); say([@"A down       " stringByAppendingString:[self read:p]]); a(0); say([@"A let go     " stringByAppendingString:[self read:p]]); };
  all(@"nothing quietened"); for (GCControllerElement *e in p.allElements) quietAll(e); all(@"quietened, menu closed"); taken = YES; way = 0; all(@"menu open, as it is"); taken = NO; stick(-1); stick(0); dpad(-1); dpad(0); a(1); a(0); say([@"menu closed again " stringByAppendingString:[self read:p]]); taken = YES; way = 1; all(@"menu open, Apple's own code still told the truth"); say([NSString stringWithFormat:@"who asked: %@", who]); say(@"END");
}
@end
@interface Scene : UIResponder <UIWindowSceneDelegate> @property (nonatomic, strong) UIWindow *window; @end
@implementation Scene - (void)scene:(UIScene *)s willConnectToSession:(UISceneSession *)e options:(UISceneConnectionOptions *)o { self.window = [[UIWindow alloc] initWithWindowScene:(UIWindowScene *)s]; self.window.rootViewController = [Page new]; [self.window makeKeyAndVisible]; } @end
@interface App : UIResponder <UIApplicationDelegate> @end
@implementation App - (UISceneConfiguration *)application:(UIApplication *)a configurationForConnectingSceneSession:(UISceneSession *)s options:(UISceneConnectionOptions *)o { UISceneConfiguration *c = [[UISceneConfiguration alloc] initWithName:nil sessionRole:s.role]; c.delegateClass = Scene.class; return c; } @end
static void threw(NSException *e) { say([NSString stringWithFormat:@"uncaught %@: %@ %@", e.name, e.reason, [[e.callStackSymbols subarrayWithRange:NSMakeRange(0, MIN(12, e.callStackSymbols.count))] componentsJoinedByString:@" | "]]); }
int main(int c, char **v) { NSSetUncaughtExceptionHandler(threw); @autoreleasepool { return UIApplicationMain(c, v, nil, @"App"); } }
