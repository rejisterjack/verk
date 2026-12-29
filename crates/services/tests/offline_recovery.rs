#[tokio::test]
async fn storage_refuses_drive_and_stream_names() {
    let storage = verk_services::AppServices::initialize_test()
        .await
        .unwrap()
        .storage;
    for key in [
        "C:/absolute",
        "documents/notes:stream",
        "documents/../escape",
    ] {
        assert!(storage.put(key, b"data").await.is_err());
    }
    storage
        .put("documents/nested/notes", b"data")
        .await
        .unwrap();
    assert_eq!(
        storage.get("documents/nested/notes").await.unwrap(),
        b"data"
    );
}
