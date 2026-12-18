use jni::{
    JNIEnv,
    objects::{JObject, JString},
    sys::{jboolean, jint, jstring},
};

#[unsafe(no_mangle)]
extern "system" fn Java_app_argus_ssh_Bridge_open(
    mut env: JNIEnv,
    _: JObject,
    json: JString,
) -> jint {
    let Ok(s) = env.get_string(&json) else {
        return 0;
    };
    crate::open(&String::from(s))
}

#[unsafe(no_mangle)]
extern "system" fn Java_app_argus_ssh_Bridge_push(
    mut env: JNIEnv,
    _: JObject,
    id: jint,
    json: JString,
) -> jboolean {
    let Ok(s) = env.get_string(&json) else {
        return 0;
    };
    crate::push(id, &String::from(s)).into()
}

#[unsafe(no_mangle)]
extern "system" fn Java_app_argus_ssh_Bridge_read(env: JNIEnv, _: JObject, id: jint) -> jstring {
    crate::read(id)
        .and_then(|s| env.new_string(s).ok())
        .map_or(std::ptr::null_mut(), |s| s.into_raw())
}

#[unsafe(no_mangle)]
extern "system" fn Java_app_argus_ssh_Bridge_close(_: JNIEnv, _: JObject, id: jint) {
    crate::close(id);
}
