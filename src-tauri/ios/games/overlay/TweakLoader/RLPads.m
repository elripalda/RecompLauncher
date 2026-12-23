// The controller in a running game: holding View (Create on PlayStation) opens the menu, and
// View + RB (Create + R1) takes a screenshot, as on a computer (src/pads.rs).
//
// The buttons are looked at 30 times a second, and only with a controller connected. A game can have
// just one handler on each button, so none of them is ever taken from it to do this.

@import ObjectiveC;
#import "RLGuest.h"

typedef NS_OPTIONS(NSUInteger, RLPress) {
    RLView = 1 << 0, RLShot = 1 << 1, RLUp = 1 << 2, RLDown = 1 << 3, RLPick = 1 << 4, RLBack = 1 << 5, RLOther = 1 << 6,
};
static const double kHold = .7, kRepeatAfter = .4, kRepeatEvery = .12;

static NSTimer *timer;
static BOOL taken, letGo;
static NSMutableArray<dispatch_block_t> *handlers;
// This part reads the buttons as they are while the game is told they're all up.
static __thread BOOL reading;

static double clockNow(void) { return NSProcessInfo.processInfo.systemUptime; }

// iPhone's name for View and Create. A controller without one has only Menu.
static GCControllerButtonInput *viewOf(GCExtendedGamepad *pad) { return pad.buttonOptions ?: pad.buttonMenu; }

static RLPress pressed(GCController *controller) {
    GCExtendedGamepad *pad = controller.extendedGamepad;
    if (!pad) return 0;
    GCControllerButtonInput *view = viewOf(pad);
    reading = YES;
    RLPress now = 0;
    if (view.isPressed) now |= RLView;
    if (pad.rightShoulder.isPressed) now |= RLShot;
    if (pad.dpad.up.isPressed || pad.leftThumbstick.yAxis.value > .5) now |= RLUp;
    if (pad.dpad.down.isPressed || pad.leftThumbstick.yAxis.value < -.5) now |= RLDown;
    if (pad.buttonA.isPressed) now |= RLPick;
    if (pad.buttonB.isPressed || (pad.buttonMenu.isPressed && pad.buttonMenu != view)) now |= RLBack;
    if (pad.buttonX.isPressed || pad.buttonY.isPressed || pad.leftShoulder.isPressed || pad.leftTrigger.isPressed || pad.rightTrigger.isPressed || pad.dpad.left.isPressed || pad.dpad.right.isPressed) now |= RLOther;
    reading = NO;
    return now;
}

// ---- What the game is told while the menu has the controllers

// `what` of every element of this kind answers nothing while the menu is open. Whichever class of
// Apple's really answers it is found from the element itself.
static void quiet(GCControllerElement *element, SEL what, BOOL decimal) {
    static NSMutableSet<NSValue *> *done;
    if (!done) done = [NSMutableSet new];
    Method method = class_getInstanceMethod(object_getClass(element), what);
    NSValue *key = [NSValue valueWithPointer:method];
    if (!method || [done containsObject:key]) return;
    [done addObject:key];
    IMP was = method_getImplementation(method);
    float (*number)(id, SEL) = (float (*)(id, SEL))was;
    BOOL (*yes)(id, SEL) = (BOOL (*)(id, SEL))was;
    id now = decimal
        ? (id)^float(id me) { return taken && !reading ? 0 : number(me, what); }
        : (id)^BOOL(id me) { return taken && !reading ? NO : yes(me, what); };
    method_setImplementation(method, imp_implementationWithBlock(now));
}

static void quietAll(GCControllerElement *element) {
    if ([element isKindOfClass:GCControllerButtonInput.class]) {
        quiet(element, @selector(isPressed), NO);
        quiet(element, @selector(isTouched), NO);
        quiet(element, @selector(value), YES);
    } else if ([element isKindOfClass:GCControllerAxisInput.class]) {
        quiet(element, @selector(value), YES);
    } else if ([element isKindOfClass:GCControllerDirectionPad.class]) {
        GCControllerDirectionPad *pad = (GCControllerDirectionPad *)element;
        for (GCControllerElement *part in @[pad.up, pad.xAxis]) quietAll(part);
    }
}

// Set aside until the controllers are given back.
static id handlerOf(id owner, NSString *name) {
    if (![owner respondsToSelector:NSSelectorFromString(name)]) return nil;
    id handler = [owner valueForKey:name];
    if (!handler) return nil;
    [owner setValue:nil forKey:name];
    [handlers addObject:^{ [owner setValue:handler forKey:name]; }];
    return handler;
}

// A game that waits to be told of each press would never hear that View, which opened the menu, is
// up again: it's told so now.
static void hush(GCController *controller) {
    GCExtendedGamepad *pad = controller.extendedGamepad;
    if (!pad) return;
    NSMutableArray<GCControllerButtonInput *> *down = [NSMutableArray new];
    for (GCControllerElement *element in pad.allElements) {
        quietAll(element);
        handlerOf(element, @"touchedChangedHandler");
        if (![element isKindOfClass:GCControllerButtonInput.class]) {
            handlerOf(element, @"valueChangedHandler");
            continue;
        }
        GCControllerButtonInput *button = (GCControllerButtonInput *)element;
        reading = YES;
        BOOL isDown = button.isPressed;
        reading = NO;
        GCControllerButtonValueChangedHandler value = handlerOf(button, @"valueChangedHandler"), press = handlerOf(button, @"pressedChangedHandler");
        if (!isDown) continue;
        [down addObject:button];
        if (value) value(button, 0, NO);
        if (press) press(button, 0, NO);
    }
    GCExtendedGamepadValueChangedHandler any = handlerOf(pad, @"valueChangedHandler");
    if (any) for (GCControllerButtonInput *button in down) any(pad, button);
}

// ---- Watching

@implementation RLPads

+ (BOOL)any { return timer != nil; }

+ (void)watch {
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserver:self selector:@selector(changed) name:GCControllerDidConnectNotification object:nil];
    [center addObserver:self selector:@selector(changed) name:GCControllerDidDisconnectNotification object:nil];
    [self changed];
}

+ (void)changed {
    BOOL any = NO;
    GCController *first = nil;
    for (GCController *controller in GCController.controllers) {
        GCExtendedGamepad *pad = controller.extendedGamepad;
        if (!pad) continue;
        any = YES;
        if (!first) first = controller;
        // iOS has its own use for holding this button (it saves a clip of the game).
        pad.buttonOptions.preferredSystemGestureState = GCSystemGestureStateDisabled;
    }
    if (any == self.any) return;
    [timer invalidate];
    timer = nil;
    if (!any) return [RLMenu close];
    [RLMenu readyFor:first];
    timer = [NSTimer timerWithTimeInterval:1 / 30. target:self selector:@selector(look) userInfo:nil repeats:YES];
    timer.tolerance = .008;
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
}

+ (void)take {
    letGo = NO;
    if (taken) return;
    taken = YES;
    handlers = [NSMutableArray new];
    for (GCController *controller in GCController.controllers) hush(controller);
}

+ (void)giveBack { letGo = taken; }

+ (void)look {
    static RLPress last;
    static double since;
    static BOOL used;
    if (!RLGuest.playing) return;
    RLPress now = 0;
    GCController *holding = nil;
    for (GCController *controller in GCController.controllers) {
        RLPress of = pressed(controller);
        if (of & RLView) holding = controller;
        now |= of;
    }
    RLPress came = now & ~last;
    last = now;
    if (letGo) {
        if (now) return;
        letGo = taken = NO;
        for (dispatch_block_t back in handlers) back();
        handlers = nil;
        return;
    }
    if (RLMenu.open) return [self steer:now came:came];
    if (came & RLView) {
        since = clockNow();
        used = NO;
    }
    if (!(now & RLView) || used) return;
    if (came & RLShot) {
        used = YES;
        return [RLMenu shoot];
    }
    // View with another button is something of the game's own.
    if (now & ~RLView) used = YES;
    if (used || clockNow() - since < kHold) return;
    used = YES;
    [RLMenu openFor:holding];
}

// A direction held down repeats, like a keyboard.
+ (void)steer:(RLPress)now came:(RLPress)came {
    static double next;
    RLPress ways = RLUp | RLDown;
    BOOL fresh = (came & ways) != 0;
    if (fresh || ((now & ways) && clockNow() > next)) {
        next = clockNow() + (fresh ? kRepeatAfter : kRepeatEvery);
        [RLMenu move:now & RLUp ? -1 : 1];
    }
    if (came & RLPick) return [RLMenu pick];
    if (came & (RLBack | RLView)) [RLMenu close];
}

@end
